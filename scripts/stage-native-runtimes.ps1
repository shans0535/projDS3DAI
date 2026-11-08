param(
  [string]$LlamaCli,
  [string]$LlamaRuntimeDirectory,
  [string]$LlamaCpuRuntimeDirectory,
  [string]$LlamaVulkanRuntimeDirectory,
  [string]$AiModel,
  [string]$RenderWorker,
  [string]$RenderRuntimeDirectory,
  [string]$ModelLicense,
  [string]$ModelLicenseFile,
  [string]$ModelSource,
  [string]$ModelExpectedSha256,
  [long]$ModelExpectedBytes,
  [string]$RuntimeLicense,
  [string]$RuntimeSource,
  [string]$RuntimeVersion,
  [string]$RuntimeArchiveSha256,
  [string]$VulkanRuntimeArchiveSha256,
  [string]$RuntimeAttestation,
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

$DirectoryInputs = @($LlamaRuntimeDirectory, $LlamaCpuRuntimeDirectory, $LlamaVulkanRuntimeDirectory) | Where-Object { $_ }
if ($LlamaCli -and $DirectoryInputs.Count -gt 0) {
  throw 'Use either -LlamaCli for legacy single-file staging or directory-based staging, not both.'
}
if ($LlamaRuntimeDirectory -and $LlamaCpuRuntimeDirectory) {
  throw 'Use either -LlamaRuntimeDirectory as the legacy CPU input or -LlamaCpuRuntimeDirectory, not both.'
}
if ($DirectoryInputs.Count -gt 0) {
  if (-not $RuntimeLicense -or -not $RuntimeSource -or -not $RuntimeVersion -or
      $RuntimeArchiveSha256 -notmatch '^[a-fA-F0-9]{64}$' -or -not $RuntimeAttestation) {
    throw 'Complete llama.cpp staging requires license, source, version, CPU archive SHA-256, and attestation provenance.'
  }
  $RuntimeStage = Join-Path $ResourceRoot 'ai'
  New-Item -ItemType Directory -Force $RuntimeStage | Out-Null
  Get-ChildItem $RuntimeStage -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^(llama|ggml|libomp).*\.(exe|dll)$' -or $_.Name -eq 'LICENSE-LLVM-OpenMP' } |
    Remove-Item -Force
  $CpuInput = if ($LlamaCpuRuntimeDirectory) { $LlamaCpuRuntimeDirectory } else { $LlamaRuntimeDirectory }
  $BackendInputs = @()
  if ($CpuInput) { $BackendInputs += [ordered]@{ id = 'cpu'; name = 'llama.cpp Windows CPU x64 runtime'; path = $CpuInput; archiveSha256 = $RuntimeArchiveSha256 } }
  if ($LlamaVulkanRuntimeDirectory) {
    if ($VulkanRuntimeArchiveSha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Vulkan archive SHA-256 must contain exactly 64 hexadecimal characters.' }
    $BackendInputs += [ordered]@{ id = 'vulkan'; name = 'llama.cpp Windows Vulkan x64 runtime'; path = $LlamaVulkanRuntimeDirectory; archiveSha256 = $VulkanRuntimeArchiveSha256 }
  }
  $Components = @()
  foreach ($Backend in $BackendInputs) {
    if (-not (Test-Path $Backend.path -PathType Container)) { throw "llama.cpp $($Backend.id) runtime directory does not exist: $($Backend.path)" }
    $SourceRoot = (Resolve-Path $Backend.path).Path.TrimEnd('\', '/')
    $BackendStage = Join-Path $RuntimeStage $Backend.id
    if (Test-Path $BackendStage) { Remove-Item $BackendStage -Recurse -Force }
    New-Item -ItemType Directory -Force $BackendStage | Out-Null
    $RuntimeFiles = @()
    Get-ChildItem $SourceRoot -File -Recurse | ForEach-Object {
      $RelativePath = $_.FullName.Substring($SourceRoot.Length).TrimStart('\', '/').Replace('\', '/')
      $Destination = Join-Path $BackendStage ($RelativePath.Replace('/', '\'))
      New-Item -ItemType Directory -Force (Split-Path -Parent $Destination) | Out-Null
      Copy-Item $_.FullName $Destination -Force
      $RuntimeFiles += [ordered]@{ file = $RelativePath; sha256 = (Get-FileHash $Destination -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
    if ('llama-cli.exe' -notin $RuntimeFiles.file) { throw "llama.cpp $($Backend.id) runtime does not contain llama-cli.exe." }
    $Components += [ordered]@{
      id = $Backend.id
      name = $Backend.name
      source = $RuntimeSource
      version = $RuntimeVersion
      license = $RuntimeLicense
      archiveSha256 = $Backend.archiveSha256.ToLowerInvariant()
      attestation = $RuntimeAttestation
      files = $RuntimeFiles
    }
  }
  [ordered]@{ schemaVersion = 2; components = $Components } |
    ConvertTo-Json -Depth 6 | Set-Content (Join-Path $RuntimeStage 'runtime-provenance.json') -Encoding UTF8
} elseif ($LlamaCli) {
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
  $ActualModelHash = (Get-FileHash $AiModel -Algorithm SHA256).Hash.ToLowerInvariant()
  $ActualModelBytes = (Get-Item $AiModel).Length
  if ($ModelExpectedSha256 -and $ActualModelHash -ne $ModelExpectedSha256.ToLowerInvariant()) {
    throw 'Model SHA-256 does not match the pinned provenance.'
  }
  if ($ModelExpectedBytes -gt 0 -and $ActualModelBytes -ne $ModelExpectedBytes) {
    throw 'Model size does not match the pinned provenance.'
  }
  $ModelStage = Join-Path $ResourceRoot 'ai\model'
  Copy-VerifiedFile $AiModel (Join-Path $ModelStage 'assistant.gguf')
  if ($ModelLicenseFile) { Copy-VerifiedFile $ModelLicenseFile (Join-Path $ModelStage (Split-Path $ModelLicenseFile -Leaf)) }
  [ordered]@{
    schemaVersion = 1
    source = $ModelSource
    license = $ModelLicense
    file = 'assistant.gguf'
    bytes = $ActualModelBytes
    sha256 = $ActualModelHash
  } | ConvertTo-Json | Set-Content (Join-Path $ModelStage 'provenance.json') -Encoding UTF8
}
$RenderComponents = @()
$RenderProvenancePath = Join-Path $ResourceRoot 'render\provenance.json'
$RenderChanged = [bool]($RenderWorker -or $RenderRuntimeDirectory)
if ($RenderChanged -and (Test-Path $RenderProvenancePath -PathType Leaf)) {
  $ExistingRenderProvenance = Get-Content $RenderProvenancePath -Raw | ConvertFrom-Json
  if ($ExistingRenderProvenance.schemaVersion -ne 1 -or -not $ExistingRenderProvenance.components) {
    throw 'Existing render provenance is invalid.'
  }
  $RenderComponents = @($ExistingRenderProvenance.components)
}
if ($RenderWorker) {
  if (-not $RenderWorkerLicense -or -not $RenderWorkerSource) {
    throw 'Staging the render worker requires -RenderWorkerLicense and -RenderWorkerSource provenance.'
  }
  $RenderWorkerStage = Join-Path $ResourceRoot 'render\formai-render-worker.exe'
  Copy-VerifiedFile $RenderWorker $RenderWorkerStage
  $RenderComponents = @($RenderComponents | Where-Object { $_.name -ne 'FORM AI render worker' })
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
  $RenderComponents = @($RenderComponents | Where-Object { $_.name -ne 'LuxCoreRender runtime' })
  $RenderComponents += [ordered]@{
    name = 'LuxCoreRender runtime'
    source = $LuxCoreSource
    version = $LuxCoreVersion
    license = $LuxCoreLicense
    archiveSha256 = $LuxCoreArchiveSha256.ToLowerInvariant()
    files = $RuntimeFiles
  }
}
if ($RenderChanged) {
  if ($RenderComponents.Count -eq 0) { throw 'Render staging did not produce any provenance components.' }
  [ordered]@{
    schemaVersion = 1
    components = $RenderComponents
  } | ConvertTo-Json -Depth 6 | Set-Content $RenderProvenancePath -Encoding UTF8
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
