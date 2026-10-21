param(
  [switch]$RequireAi,
  [switch]$RequireRender,
  [switch]$RequireGeometry,
  [string]$ResourceRoot
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
if (-not $ResourceRoot) {
  $ResourceRoot = Join-Path $Repository 'src-tauri\resources'
}
$ResourceRoot = [IO.Path]::GetFullPath($ResourceRoot)
$ManifestPath = Join-Path $ResourceRoot 'runtime-manifest.json'

function Assert-File {
  param([string]$Path, [string]$Description)
  if (-not (Test-Path $Path -PathType Leaf)) {
    throw "$Description is missing: $Path"
  }
}

function Read-Provenance {
  param([string]$Path, [string]$ArtifactPath, [string]$Description)
  Assert-File $Path "$Description provenance"
  $Provenance = Get-Content $Path -Raw | ConvertFrom-Json
  if (-not $Provenance.source -or -not $Provenance.license -or -not $Provenance.sha256) {
    throw "$Description provenance must contain source, license, and sha256"
  }
  $ActualHash = (Get-FileHash $ArtifactPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($ActualHash -ne $Provenance.sha256.ToLowerInvariant()) {
    throw "$Description provenance hash does not match $ArtifactPath"
  }
}

Assert-File $ManifestPath 'Native runtime manifest'
$Manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
if (@($Manifest).Count -eq 0) { throw 'Native runtime manifest is empty' }

foreach ($Entry in $Manifest) {
  if (-not $Entry.path -or -not $Entry.sha256) {
    throw 'Native runtime manifest contains an invalid entry'
  }
  $Artifact = Join-Path $ResourceRoot ($Entry.path.Replace('/', '\'))
  Assert-File $Artifact "Manifest artifact $($Entry.path)"
  $ActualBytes = (Get-Item $Artifact).Length
  if ($ActualBytes -ne $Entry.bytes) {
    throw "Runtime size mismatch for $($Entry.path): expected $($Entry.bytes), found $ActualBytes"
  }
  $ActualHash = (Get-FileHash $Artifact -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($ActualHash -ne $Entry.sha256.ToLowerInvariant()) {
    throw "Runtime checksum mismatch for $($Entry.path)"
  }
}

if ($RequireGeometry) {
  Assert-File (Join-Path $ResourceRoot 'geometry-occt\formai-geometry-occt.exe') 'OCCT geometry worker'
}

if ($RequireAi) {
  $Runtime = Join-Path $ResourceRoot 'ai\llama-cli.exe'
  $Model = Join-Path $ResourceRoot 'ai\model\assistant.gguf'
  Assert-File $Runtime 'llama.cpp runtime'
  Assert-File $Model 'Licensed GGUF model'
  Read-Provenance (Join-Path $ResourceRoot 'ai\runtime-provenance.json') $Runtime 'llama.cpp runtime'
  Read-Provenance (Join-Path $ResourceRoot 'ai\model\provenance.json') $Model 'GGUF model'
}

if ($RequireRender) {
  $RenderRoot = Join-Path $ResourceRoot 'render'
  Assert-File (Join-Path $RenderRoot 'formai-render-worker.exe') 'LuxCore/OIDN render worker'
  Assert-File (Join-Path $RenderRoot 'luxcoreconsole.exe') 'LuxCore console'
  $RenderFiles = @(Get-ChildItem $RenderRoot -File -Recurse)
  if (-not ($RenderFiles.Name -match '^luxcore.*\.dll$')) { throw 'LuxCore runtime library is missing' }
  if (-not ($RenderFiles.Name -match '^(LuxOpenImageDenoise|OpenImageDenoise|oidn).*\.dll$')) { throw 'Open Image Denoise runtime library is missing' }
  if (-not ($RenderFiles.Name -match '^(COPYING|LICENSE)(\..+)?$')) { throw 'LuxCore/OIDN license text is missing' }

  $ProvenancePath = Join-Path $RenderRoot 'provenance.json'
  Assert-File $ProvenancePath 'Render bundle provenance'
  $Provenance = Get-Content $ProvenancePath -Raw | ConvertFrom-Json
  if ($Provenance.schemaVersion -ne 1 -or @($Provenance.components).Count -lt 2) {
    throw 'Render bundle provenance must describe the worker and LuxCore runtime'
  }
  foreach ($Component in $Provenance.components) {
    if (-not $Component.name -or -not $Component.source -or -not $Component.license -or @($Component.files).Count -eq 0) {
      throw 'Render component provenance is incomplete'
    }
    if ($Component.name -eq 'LuxCoreRender runtime' -and (
      -not $Component.version -or $Component.archiveSha256 -notmatch '^[a-fA-F0-9]{64}$'
    )) {
      throw 'LuxCore runtime provenance must include version and archive SHA-256'
    }
    foreach ($File in $Component.files) {
      if (-not $File.file -or $File.sha256 -notmatch '^[a-fA-F0-9]{64}$') {
        throw 'Render artifact provenance is incomplete'
      }
      $Artifact = Join-Path $RenderRoot ($File.file.Replace('/', '\'))
      Assert-File $Artifact "Render provenance artifact $($File.file)"
      $ActualHash = (Get-FileHash $Artifact -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($ActualHash -ne $File.sha256.ToLowerInvariant()) {
        throw "Render provenance hash does not match $($File.file)"
      }
    }
  }
  $ProvenanceFiles = @($Provenance.components.files.file)
  foreach ($File in $RenderFiles | Where-Object { $_.Name -notin @('README.txt', 'provenance.json') }) {
    $RelativePath = $File.FullName.Substring($RenderRoot.Length + 1).Replace('\', '/')
    if ($RelativePath -notin $ProvenanceFiles) { throw "Render runtime file lacks provenance: $RelativePath" }
  }
}

Write-Host "Verified $(@($Manifest).Count) native runtime files."
if ($RequireAi) { Write-Host 'AI runtime and model provenance verified.' }
if ($RequireRender) { Write-Host 'Render runtime provenance verified.' }
if ($RequireGeometry) { Write-Host 'OCCT geometry worker verified.' }
