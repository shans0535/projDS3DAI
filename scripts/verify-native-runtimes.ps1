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
  $Worker = Join-Path $ResourceRoot 'render\formai-render-worker.exe'
  Assert-File $Worker 'LuxCore/OIDN render worker'
  Read-Provenance (Join-Path $ResourceRoot 'render\provenance.json') $Worker 'Render worker'
}

Write-Host "Verified $(@($Manifest).Count) native runtime files."
if ($RequireAi) { Write-Host 'AI runtime and model provenance verified.' }
if ($RequireRender) { Write-Host 'Render runtime provenance verified.' }
if ($RequireGeometry) { Write-Host 'OCCT geometry worker verified.' }
