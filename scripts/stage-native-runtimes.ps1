param(
  [string]$LlamaCli,
  [string]$AiModel,
  [string]$RenderWorker,
  [string]$RenderRuntimeDirectory,
  [string]$ModelLicense,
  [string]$ModelSource,
  [string]$RuntimeLicense,
  [string]$RuntimeSource,
  [string]$RenderWorkerLicense,
  [string]$RenderWorkerSource,
  [string]$LuxCoreLicense,
  [string]$LuxCoreSource,
  [string]$LuxCoreVersion,
  [string]$LuxCoreArchiveSha256,
  [string]$ResourceRoot
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
if (-not $ResourceRoot) {
  $ResourceRoot = Join-Path $Repository 'src-tauri\resources'
}
$ResourceRoot = [IO.Path]::GetFullPath($ResourceRoot)

function Copy-VerifiedFile {
  param([string]$Source, [string]$Destination)
  if (-not (Test-Path $Source -PathType Leaf)) { throw "Runtime file does not exist: $Source" }
  New-Item -ItemType Directory -Force (Split-Path -Parent $Destination) | Out-Null
  Copy-Item $Source $Destination -Force
}

if ($LlamaCli) {
  if (-not $RuntimeLicense -or -not $RuntimeSource) {
    throw 'Staging llama.cpp requires -RuntimeLicense and -RuntimeSource provenance.'
  }
  $RuntimeStage = Join-Path $ResourceRoot 'ai\llama-cli.exe'
  Copy-VerifiedFile $LlamaCli $RuntimeStage
  [ordered]@{
    source = $RuntimeSource
    license = $RuntimeLicense
    file = 'llama-cli.exe'
    sha256 = (Get-FileHash $RuntimeStage -Algorithm SHA256).Hash.ToLowerInvariant()
  } | ConvertTo-Json | Set-Content (Join-Path $ResourceRoot 'ai\runtime-provenance.json') -Encoding UTF8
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
$RenderComponents = @()
if ($RenderWorker) {
  if (-not $RenderWorkerLicense -or -not $RenderWorkerSource) {
    throw 'Staging the render worker requires -RenderWorkerLicense and -RenderWorkerSource provenance.'
  }
  $RenderWorkerStage = Join-Path $ResourceRoot 'render\formai-render-worker.exe'
  Copy-VerifiedFile $RenderWorker $RenderWorkerStage
  $RenderComponents += [ordered]@{
    name = 'FORM AI render worker'
    source = $RenderWorkerSource
    license = $RenderWorkerLicense
    files = @([ordered]@{
      file = 'formai-render-worker.exe'
      sha256 = (Get-FileHash $RenderWorkerStage -Algorithm SHA256).Hash.ToLowerInvariant()
    })
  }
}
if ($RenderRuntimeDirectory) {
  if (-not $LuxCoreLicense -or -not $LuxCoreSource -or -not $LuxCoreVersion -or -not $LuxCoreArchiveSha256) {
    throw 'Staging LuxCore requires -LuxCoreLicense, -LuxCoreSource, -LuxCoreVersion, and -LuxCoreArchiveSha256 provenance.'
  }
  if ($LuxCoreArchiveSha256 -notmatch '^[a-fA-F0-9]{64}$') {
    throw 'LuxCore archive SHA-256 must contain exactly 64 hexadecimal characters.'
  }
  if (-not (Test-Path $RenderRuntimeDirectory -PathType Container)) {
    throw "Render runtime directory does not exist: $RenderRuntimeDirectory"
  }
  $RenderRuntimeDirectory = (Resolve-Path $RenderRuntimeDirectory).Path.TrimEnd('\', '/')
  $RenderStage = Join-Path $ResourceRoot 'render'
  New-Item -ItemType Directory -Force $RenderStage | Out-Null
  $RuntimeFiles = @()
  Get-ChildItem $RenderRuntimeDirectory -File -Recurse | ForEach-Object {
    $RelativePath = $_.FullName.Substring($RenderRuntimeDirectory.Length).TrimStart('\', '/').Replace('\', '/')
    $Destination = Join-Path $RenderStage ($RelativePath.Replace('/', '\'))
    New-Item -ItemType Directory -Force (Split-Path -Parent $Destination) | Out-Null
    Copy-Item $_.FullName $Destination -Force
    $RuntimeFiles += [ordered]@{
      file = $RelativePath
      sha256 = (Get-FileHash $Destination -Algorithm SHA256).Hash.ToLowerInvariant()
    }
  }
  if ($RuntimeFiles.Count -eq 0) { throw 'Render runtime directory is empty.' }
  $RenderComponents += [ordered]@{
    name = 'LuxCoreRender runtime'
    source = $LuxCoreSource
    version = $LuxCoreVersion
    license = $LuxCoreLicense
    archiveSha256 = $LuxCoreArchiveSha256.ToLowerInvariant()
    files = $RuntimeFiles
  }
}
if ($RenderComponents.Count -gt 0) {
  [ordered]@{
    schemaVersion = 1
    components = $RenderComponents
  } | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $ResourceRoot 'render\provenance.json') -Encoding UTF8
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
