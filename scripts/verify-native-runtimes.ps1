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
  $AiRoot = Join-Path $ResourceRoot 'ai'
  $Model = Join-Path $AiRoot 'model\assistant.gguf'

  $RuntimeProvenancePath = Join-Path $AiRoot 'runtime-provenance.json'
  Assert-File $RuntimeProvenancePath 'llama.cpp runtime provenance'
  $RuntimeProvenance = Get-Content $RuntimeProvenancePath -Raw | ConvertFrom-Json
  if ($RuntimeProvenance.schemaVersion -ne 2 -or @($RuntimeProvenance.components).Count -lt 1) {
    throw 'llama.cpp runtime provenance must contain isolated backend components'
  }
  if ('cpu' -notin $RuntimeProvenance.components.id) { throw 'llama.cpp CPU fallback component is missing' }
  foreach ($Component in $RuntimeProvenance.components) {
    if ($Component.id -notin @('cpu', 'vulkan') -or -not $Component.source -or -not $Component.version -or
        -not $Component.license -or $Component.archiveSha256 -notmatch '^[a-fA-F0-9]{64}$' -or
        $Component.attestation -notmatch '^https://github\.com/' -or @($Component.files).Count -lt 2) {
      throw 'llama.cpp backend provenance is incomplete'
    }
    foreach ($File in $Component.files) {
      if (-not $File.file -or $File.sha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'llama.cpp runtime file provenance is incomplete' }
      $Artifact = Join-Path (Join-Path $AiRoot $Component.id) ($File.file.Replace('/', '\'))
      Assert-File $Artifact "llama.cpp $($Component.id) provenance artifact $($File.file)"
      $ActualHash = (Get-FileHash $Artifact -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($ActualHash -ne $File.sha256.ToLowerInvariant()) { throw "llama.cpp runtime provenance hash does not match $($Component.id)/$($File.file)" }
    }
    foreach ($Required in @('llama-cli.exe', 'llama-cli-impl.dll', 'llama-common.dll', 'llama.dll', 'ggml.dll', 'ggml-base.dll', 'LICENSE-LLAMA-CPP.txt')) {
      if ($Required -notin $Component.files.file) { throw "llama.cpp $($Component.id) required runtime file lacks provenance: $Required" }
    }
    $BackendRoot = Join-Path $AiRoot $Component.id
    foreach ($File in Get-ChildItem $BackendRoot -File -Recurse) {
      $RelativePath = $File.FullName.Substring($BackendRoot.Length + 1).Replace('\', '/')
      if ($RelativePath -notin $Component.files.file) { throw "llama.cpp $($Component.id) runtime file lacks provenance: $RelativePath" }
    }
  }

  $ModelProvenancePath = Join-Path $AiRoot 'model\provenance.json'
  Assert-File $ModelProvenancePath 'GGUF model provenance'
  $ModelProvenance = Get-Content $ModelProvenancePath -Raw | ConvertFrom-Json
  if ($ModelProvenance.schemaVersion -ne 1 -or -not $ModelProvenance.source -or
      -not $ModelProvenance.license -or $ModelProvenance.file -ne 'assistant.gguf' -or
      $ModelProvenance.bytes -le 0 -or $ModelProvenance.sha256 -notmatch '^[a-fA-F0-9]{64}$') {
    throw 'GGUF model provenance is incomplete'
  }
  if (Test-Path $Model -PathType Leaf) {
    if ($ModelProvenance.bytes -ne (Get-Item $Model).Length) {
      throw 'GGUF model size does not match its pinned provenance'
    }
    $ModelHash = (Get-FileHash $Model -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ModelHash -ne $ModelProvenance.sha256.ToLowerInvariant()) {
      throw 'GGUF model provenance hash does not match assistant.gguf'
    }
  }
  if (-not (Get-ChildItem (Join-Path $AiRoot 'model') -File | Where-Object { $_.Name -match 'LICENSE|APACHE' })) {
    throw 'GGUF model license text is missing'
  }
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
