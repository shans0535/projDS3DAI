param(
  [string]$LlamaCli,
  [string]$AiModel,
  [string]$RenderWorker,
  [string]$RenderRuntimeDirectory,
  [string]$ModelLicense,
  [string]$ModelSource
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$ResourceRoot = Join-Path $Repository 'src-tauri\resources'

function Copy-VerifiedFile {
  param([string]$Source, [string]$Destination)
  if (-not (Test-Path $Source -PathType Leaf)) { throw "Runtime file does not exist: $Source" }
  New-Item -ItemType Directory -Force (Split-Path -Parent $Destination) | Out-Null
  Copy-Item $Source $Destination -Force
}

if ($LlamaCli) {
  Copy-VerifiedFile $LlamaCli (Join-Path $ResourceRoot 'ai\llama-cli.exe')
}
if ($AiModel) {
  if (-not $ModelLicense -or -not $ModelSource) {
    throw 'Staging model weights requires -ModelLicense and -ModelSource provenance.'
  }
  $ModelStage = Join-Path $ResourceRoot 'ai\model'
  Copy-VerifiedFile $AiModel (Join-Path $ModelStage 'assistant.gguf')
  [ordered]@{
    source = $ModelSource
    license = $ModelLicense
    file = 'assistant.gguf'
    sha256 = (Get-FileHash (Join-Path $ModelStage 'assistant.gguf') -Algorithm SHA256).Hash.ToLowerInvariant()
  } | ConvertTo-Json | Set-Content (Join-Path $ModelStage 'provenance.json') -Encoding UTF8
}
if ($RenderWorker) {
  Copy-VerifiedFile $RenderWorker (Join-Path $ResourceRoot 'render\formai-render-worker.exe')
}
if ($RenderRuntimeDirectory) {
  if (-not (Test-Path $RenderRuntimeDirectory -PathType Container)) {
    throw "Render runtime directory does not exist: $RenderRuntimeDirectory"
  }
  $RenderStage = Join-Path $ResourceRoot 'render'
  Get-ChildItem $RenderRuntimeDirectory -File | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $RenderStage $_.Name) -Force
  }
}

$Manifest = Get-ChildItem $ResourceRoot -File -Recurse |
  Where-Object {
    $_.Name -ne 'runtime-manifest.json' -and
    -not $_.FullName.StartsWith((Join-Path $ResourceRoot 'compliance'))
  } |
  Sort-Object FullName |
  ForEach-Object {
    [ordered]@{
      path = $_.FullName.Substring($ResourceRoot.Length + 1).Replace('\', '/')
      bytes = $_.Length
      sha256 = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
  }
$Manifest | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $ResourceRoot 'runtime-manifest.json') -Encoding UTF8
Write-Host "Native runtime manifest generated with $($Manifest.Count) files."
