$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$StageScript = Join-Path $PSScriptRoot 'stage-native-runtimes.ps1'
$VerifyScript = Join-Path $PSScriptRoot 'verify-native-runtimes.ps1'
$Workspace = Join-Path ([IO.Path]::GetTempPath()) ("formai-runtime-tools-" + [Guid]::NewGuid())
$Inputs = Join-Path $Workspace 'inputs'
$Resources = Join-Path $Workspace 'resources'

try {
  New-Item -ItemType Directory -Force $Inputs | Out-Null
  $LlamaCpu = Join-Path $Inputs 'llama-cpu'
  $LlamaVulkan = Join-Path $Inputs 'llama-vulkan'
  $Model = Join-Path $Inputs 'assistant.gguf'
  $ModelLicense = Join-Path $Inputs 'QWEN-APACHE-2.0.txt'
  $Render = Join-Path $Inputs 'formai-render-worker.exe'
  $LuxCore = Join-Path $Inputs 'luxcore'
  New-Item -ItemType Directory -Force $LlamaCpu | Out-Null
  New-Item -ItemType Directory -Force $LlamaVulkan | Out-Null
  New-Item -ItemType Directory -Force (Join-Path $LuxCore 'oidn') | Out-Null
  foreach ($Backend in @($LlamaCpu, $LlamaVulkan)) {
    foreach ($File in @('llama-cli.exe', 'llama-cli-impl.dll', 'llama-common.dll', 'llama.dll', 'ggml.dll', 'ggml-base.dll', 'libomp.dll', 'LICENSE-LLAMA-CPP.txt', 'LICENSE-LLVM-OpenMP')) {
      [IO.File]::WriteAllBytes((Join-Path $Backend $File), [Text.Encoding]::UTF8.GetBytes("$Backend $File fixture"))
    }
  }
  [IO.File]::WriteAllBytes((Join-Path $LlamaVulkan 'ggml-vulkan.dll'), [Text.Encoding]::UTF8.GetBytes('vulkan fixture'))
  [IO.File]::WriteAllBytes($Model, [Text.Encoding]::UTF8.GetBytes('model fixture'))
  Set-Content $ModelLicense 'Apache-2.0 fixture' -Encoding UTF8
  [IO.File]::WriteAllBytes($Render, [Text.Encoding]::UTF8.GetBytes('render fixture'))
  [IO.File]::WriteAllBytes((Join-Path $LuxCore 'luxcoreconsole.exe'), [Text.Encoding]::UTF8.GetBytes('console fixture'))
  [IO.File]::WriteAllBytes((Join-Path $LuxCore 'luxcore.dll'), [Text.Encoding]::UTF8.GetBytes('luxcore fixture'))
  [IO.File]::WriteAllBytes((Join-Path $LuxCore 'oidn\OpenImageDenoise.dll'), [Text.Encoding]::UTF8.GetBytes('oidn fixture'))
  Set-Content (Join-Path $LuxCore 'LICENSE.txt') 'Apache-2.0 fixture' -Encoding UTF8

  # Run from the workspace: Resolve-Path -Relative breaks when temp and checkout are on different drives
  Push-Location $Workspace
  & $StageScript `
    -LlamaCpuRuntimeDirectory $LlamaCpu `
    -LlamaVulkanRuntimeDirectory $LlamaVulkan `
    -AiModel $Model `
    -ModelLicenseFile $ModelLicense `
    -RenderWorker $Render `
    -RenderRuntimeDirectory '.\inputs\luxcore' `
    -RuntimeLicense 'MIT test fixture' `
    -RuntimeSource 'https://github.com/ggml-org/llama.cpp' `
    -RuntimeVersion 'test-version' `
    -RuntimeArchiveSha256 ('b' * 64) `
    -VulkanRuntimeArchiveSha256 ('c' * 64) `
    -RuntimeAttestation 'https://github.com/ggml-org/llama.cpp/attestations/test' `
    -ModelLicense 'Test-only fixture license' `
    -ModelSource 'local test fixture' `
    -ModelExpectedSha256 ((Get-FileHash $Model -Algorithm SHA256).Hash) `
    -ModelExpectedBytes ((Get-Item $Model).Length) `
    -RenderWorkerLicense 'Proprietary test fixture' `
    -RenderWorkerSource 'local worker test fixture' `
    -LuxCoreLicense 'Apache-2.0 test fixture' `
    -LuxCoreSource 'https://github.com/LuxCoreRender/LuxCore/releases/tag/luxcorerender_v2.11.2' `
    -LuxCoreVersion '2.11.2' `
    -LuxCoreArchiveSha256 ('a' * 64) `
    -ResourceRoot $Resources
  Pop-Location

  & $VerifyScript -RequireAi -RequireRender -ResourceRoot $Resources

  $Manifest = Get-Content (Join-Path $Resources 'runtime-manifest.json') -Raw | ConvertFrom-Json
  if (@($Manifest).Count -ne 29) { throw "Expected twenty-nine staged metadata/artifact files, found $(@($Manifest).Count)" }
  if (-not (Test-Path (Join-Path $Resources 'ai\cpu\llama-cli-impl.dll')) -or
      -not (Test-Path (Join-Path $Resources 'ai\vulkan\ggml-vulkan.dll'))) {
    throw 'Isolated llama.cpp backend dependencies were not preserved'
  }
  if (-not (Test-Path (Join-Path $Resources 'render\oidn\OpenImageDenoise.dll'))) {
    throw 'Nested render runtime files were not preserved'
  }
  if (Test-Path (Join-Path $Resources 'render\inputs')) {
    throw 'Relative runtime source path leaked into the staged directory structure'
  }

  [IO.File]::WriteAllBytes($Render, [Text.Encoding]::UTF8.GetBytes('updated render fixture'))
  & $StageScript `
    -RenderWorker $Render `
    -RenderWorkerLicense 'Proprietary test fixture' `
    -RenderWorkerSource 'updated local worker test fixture' `
    -ResourceRoot $Resources
  & $VerifyScript -RequireRender -ResourceRoot $Resources
  $UpdatedRenderProvenance = Get-Content (Join-Path $Resources 'render\provenance.json') -Raw | ConvertFrom-Json
  if (@($UpdatedRenderProvenance.components).Count -ne 2 -or
      'FORM AI render worker' -notin $UpdatedRenderProvenance.components.name -or
      'LuxCoreRender runtime' -notin $UpdatedRenderProvenance.components.name) {
    throw 'Partial worker staging did not preserve LuxCore runtime provenance'
  }

  Add-Content (Join-Path $Resources 'ai\vulkan\llama-common.dll') 'tampered'
  $AiRejected = $false
  try {
    & $VerifyScript -RequireAi -ResourceRoot $Resources
  } catch {
    if ($_.Exception.Message -match 'mismatch') { $AiRejected = $true }
  }
  if (-not $AiRejected) { throw 'Checksum verification did not reject a modified llama.cpp dependency' }

  Add-Content (Join-Path $Resources 'render\formai-render-worker.exe') 'tampered'
  $Rejected = $false
  try {
    & $VerifyScript -RequireRender -ResourceRoot $Resources
  } catch {
    if ($_.Exception.Message -match 'mismatch') { $Rejected = $true }
  }
  if (-not $Rejected) { throw 'Checksum verification did not reject a modified render worker' }

  Write-Host 'Native runtime staging and verification tests passed.'
} finally {
  Remove-Item $Workspace -Recurse -Force -ErrorAction SilentlyContinue
}
