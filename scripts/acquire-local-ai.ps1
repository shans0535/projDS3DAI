param(
  [switch]$RuntimeOnly,
  [switch]$ModelOnly,
  [string]$CacheDirectory,
  [string]$ResourceRoot
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
if (-not $CacheDirectory) { $CacheDirectory = Join-Path $Repository '.cache\local-ai' }
$CacheDirectory = [IO.Path]::GetFullPath($CacheDirectory)
New-Item -ItemType Directory -Force $CacheDirectory | Out-Null

$LlamaTag = 'b11750'
$LlamaCommit = 'dd002b91f583af0b80140f9a140dc04856bfc2e0'
$LlamaCpuArchiveName = 'llama-b11750-bin-win-cpu-x64.zip'
$LlamaCpuArchiveUrl = "https://github.com/ggml-org/llama.cpp/releases/download/$LlamaTag/$LlamaCpuArchiveName"
$LlamaCpuArchiveSha256 = 'f94c819f1257eb371386ee065a29bb76e3d4fe7e3551eeb78c5ab2d3e2c1757a'
$LlamaCpuArchiveBytes = 23959487
$LlamaVulkanArchiveName = 'llama-b11750-bin-win-vulkan-x64.zip'
$LlamaVulkanArchiveUrl = "https://github.com/ggml-org/llama.cpp/releases/download/$LlamaTag/$LlamaVulkanArchiveName"
$LlamaVulkanArchiveSha256 = 'e59d478097631474361df58c5b5b81a31c5d91d81401ee20a4cbda0a0c4faaf0'
$LlamaVulkanArchiveBytes = 36751656
$LlamaAttestation = 'https://github.com/ggml-org/llama.cpp/attestations/57666056'
$LlamaLicenseUrl = "https://raw.githubusercontent.com/ggml-org/llama.cpp/$LlamaCommit/LICENSE"

$ModelRevision = 'dd26da440ef0330c47919d1ecae0966d24022222'
$ModelFile = 'qwen2.5-1.5b-instruct-q4_k_m.gguf'
$ModelUrl = "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/$ModelRevision/$ModelFile"
$ModelSha256 = '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e'
$ModelBytes = 1117320736
$ModelLicenseUrl = 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/LICENSE'

function Get-VerifiedDownload {
  param(
    [string]$Uri,
    [string]$Destination,
    [string]$Sha256,
    [long]$Bytes = 0
  )
  if (Test-Path $Destination -PathType Leaf) {
    $ExistingHash = (Get-FileHash $Destination -Algorithm SHA256).Hash.ToLowerInvariant()
    $ExistingBytes = (Get-Item $Destination).Length
    if ($ExistingHash -eq $Sha256 -and ($Bytes -eq 0 -or $ExistingBytes -eq $Bytes)) {
      Write-Host "Using verified cache: $Destination"
      return
    }
  }
  $Partial = "$Destination.partial"
  Remove-Item $Partial -Force -ErrorAction SilentlyContinue
  try {
    & curl.exe --fail --location --retry 3 --output $Partial $Uri
    if ($LASTEXITCODE -ne 0) { throw "Download failed for $Uri" }
    $ActualHash = (Get-FileHash $Partial -Algorithm SHA256).Hash.ToLowerInvariant()
    $ActualBytes = (Get-Item $Partial).Length
    if ($ActualHash -ne $Sha256) { throw "Checksum mismatch for $Uri`: expected $Sha256, found $ActualHash" }
    if ($Bytes -gt 0 -and $ActualBytes -ne $Bytes) { throw "Size mismatch for $Uri`: expected $Bytes, found $ActualBytes" }
    Move-Item $Partial $Destination -Force
  } finally {
    Remove-Item $Partial -Force -ErrorAction SilentlyContinue
  }
}

if ($RuntimeOnly -and $ModelOnly) { throw '-RuntimeOnly and -ModelOnly cannot be used together.' }
$StageArguments = @{}

if (-not $ModelOnly) {
  $RuntimeInputs = @(
    [ordered]@{ Id = 'cpu'; ArchiveName = $LlamaCpuArchiveName; Uri = $LlamaCpuArchiveUrl; Sha256 = $LlamaCpuArchiveSha256; Bytes = $LlamaCpuArchiveBytes },
    [ordered]@{ Id = 'vulkan'; ArchiveName = $LlamaVulkanArchiveName; Uri = $LlamaVulkanArchiveUrl; Sha256 = $LlamaVulkanArchiveSha256; Bytes = $LlamaVulkanArchiveBytes }
  )
  foreach ($RuntimeInput in $RuntimeInputs) {
    $Archive = Join-Path $CacheDirectory $RuntimeInput.ArchiveName
    Get-VerifiedDownload $RuntimeInput.Uri $Archive $RuntimeInput.Sha256 $RuntimeInput.Bytes
    $Extracted = Join-Path $CacheDirectory "llama-$LlamaTag-$($RuntimeInput.Id)-extracted"
    Remove-Item $Extracted -Recurse -Force -ErrorAction SilentlyContinue
    Expand-Archive -LiteralPath $Archive -DestinationPath $Extracted -Force
    $RuntimeDirectory = Join-Path $CacheDirectory "llama-$LlamaTag-$($RuntimeInput.Id)-runtime"
    Remove-Item $RuntimeDirectory -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force $RuntimeDirectory | Out-Null
    $RuntimeFiles = @('llama-cli.exe')
    $RuntimeFiles += @(Get-ChildItem $Extracted -Filter '*.dll' -File | Select-Object -ExpandProperty Name)
    $RuntimeFiles += @(Get-ChildItem $Extracted -Filter 'LICENSE*' -File | Select-Object -ExpandProperty Name)
    foreach ($File in $RuntimeFiles | Sort-Object -Unique) {
      $Source = Join-Path $Extracted $File
      if (-not (Test-Path $Source -PathType Leaf)) { throw "Required llama.cpp $($RuntimeInput.Id) runtime file is missing: $File" }
      Copy-Item $Source (Join-Path $RuntimeDirectory $File) -Force
    }
    foreach ($Required in @('llama-cli.exe', 'llama-cli-impl.dll', 'llama-common.dll', 'llama.dll', 'ggml.dll', 'ggml-base.dll')) {
      if (-not (Test-Path (Join-Path $RuntimeDirectory $Required) -PathType Leaf)) { throw "Required llama.cpp $($RuntimeInput.Id) runtime file is missing: $Required" }
    }
    if ($RuntimeInput.Id -eq 'vulkan' -and -not (Test-Path (Join-Path $RuntimeDirectory 'ggml-vulkan.dll') -PathType Leaf)) {
      throw 'The pinned Vulkan archive does not contain ggml-vulkan.dll.'
    }
    Invoke-WebRequest -UseBasicParsing -Uri $LlamaLicenseUrl -OutFile (Join-Path $RuntimeDirectory 'LICENSE-LLAMA-CPP.txt')
    if ($RuntimeInput.Id -eq 'cpu') { $StageArguments.LlamaCpuRuntimeDirectory = $RuntimeDirectory }
    else { $StageArguments.LlamaVulkanRuntimeDirectory = $RuntimeDirectory }
  }
  $StageArguments.RuntimeLicense = 'MIT; bundled LICENSE-LLAMA-CPP.txt. LLVM OpenMP runtime license included when distributed upstream.'
  $StageArguments.RuntimeSource = "https://github.com/ggml-org/llama.cpp/releases/tag/$LlamaTag; source commit $LlamaCommit"
  $StageArguments.RuntimeVersion = $LlamaTag
  $StageArguments.RuntimeArchiveSha256 = $LlamaCpuArchiveSha256
  $StageArguments.VulkanRuntimeArchiveSha256 = $LlamaVulkanArchiveSha256
  $StageArguments.RuntimeAttestation = $LlamaAttestation
}

if (-not $RuntimeOnly) {
  $Model = Join-Path $CacheDirectory $ModelFile
  Get-VerifiedDownload $ModelUrl $Model $ModelSha256 $ModelBytes
  $ModelLicense = Join-Path $CacheDirectory 'QWEN-APACHE-2.0.txt'
  Invoke-WebRequest -UseBasicParsing -Uri $ModelLicenseUrl -OutFile $ModelLicense
  $StageArguments.AiModel = $Model
  $StageArguments.ModelLicenseFile = $ModelLicense
  $StageArguments.ModelLicense = 'Apache-2.0; bundled QWEN-APACHE-2.0.txt'
  $StageArguments.ModelSource = "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/$ModelRevision"
  $StageArguments.ModelExpectedSha256 = $ModelSha256
  $StageArguments.ModelExpectedBytes = $ModelBytes
}

if ($ResourceRoot) { $StageArguments.ResourceRoot = $ResourceRoot }
& (Join-Path $PSScriptRoot 'stage-native-runtimes.ps1') @StageArguments
Write-Host 'Verified local AI artifacts acquired and staged.'
