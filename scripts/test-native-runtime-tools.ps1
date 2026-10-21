$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$StageScript = Join-Path $PSScriptRoot 'stage-native-runtimes.ps1'
$VerifyScript = Join-Path $PSScriptRoot 'verify-native-runtimes.ps1'
$Workspace = Join-Path ([IO.Path]::GetTempPath()) ("formai-runtime-tools-" + [Guid]::NewGuid())
$Inputs = Join-Path $Workspace 'inputs'
$Resources = Join-Path $Workspace 'resources'

try {
  New-Item -ItemType Directory -Force $Inputs | Out-Null
  $Llama = Join-Path $Inputs 'llama-cli.exe'
  $Model = Join-Path $Inputs 'assistant.gguf'
  $Render = Join-Path $Inputs 'formai-render-worker.exe'
  $LuxCore = Join-Path $Inputs 'luxcore'
  New-Item -ItemType Directory -Force (Join-Path $LuxCore 'oidn') | Out-Null
  [IO.File]::WriteAllBytes($Llama, [Text.Encoding]::UTF8.GetBytes('llama fixture'))
  [IO.File]::WriteAllBytes($Model, [Text.Encoding]::UTF8.GetBytes('model fixture'))
  [IO.File]::WriteAllBytes($Render, [Text.Encoding]::UTF8.GetBytes('render fixture'))
  [IO.File]::WriteAllBytes((Join-Path $LuxCore 'luxcoreconsole.exe'), [Text.Encoding]::UTF8.GetBytes('console fixture'))
  [IO.File]::WriteAllBytes((Join-Path $LuxCore 'luxcore.dll'), [Text.Encoding]::UTF8.GetBytes('luxcore fixture'))
  [IO.File]::WriteAllBytes((Join-Path $LuxCore 'oidn\OpenImageDenoise.dll'), [Text.Encoding]::UTF8.GetBytes('oidn fixture'))
  Set-Content (Join-Path $LuxCore 'LICENSE.txt') 'Apache-2.0 fixture' -Encoding UTF8

  & $StageScript `
    -LlamaCli $Llama `
    -AiModel $Model `
    -RenderWorker $Render `
    -RenderRuntimeDirectory (Resolve-Path -Relative $LuxCore) `
    -RuntimeLicense 'MIT' `
    -RuntimeSource 'https://github.com/ggml-org/llama.cpp' `
    -ModelLicense 'Test-only fixture license' `
    -ModelSource 'local test fixture' `
    -RenderWorkerLicense 'Proprietary test fixture' `
    -RenderWorkerSource 'local worker test fixture' `
    -LuxCoreLicense 'Apache-2.0 test fixture' `
    -LuxCoreSource 'https://github.com/LuxCoreRender/LuxCore/releases/tag/luxcorerender_v2.11.2' `
    -LuxCoreVersion '2.11.2' `
    -LuxCoreArchiveSha256 ('a' * 64) `
    -ResourceRoot $Resources

  & $VerifyScript -RequireAi -RequireRender -ResourceRoot $Resources

  $Manifest = Get-Content (Join-Path $Resources 'runtime-manifest.json') -Raw | ConvertFrom-Json
  if (@($Manifest).Count -ne 10) { throw "Expected ten staged metadata/artifact files, found $(@($Manifest).Count)" }
  if (-not (Test-Path (Join-Path $Resources 'render\oidn\OpenImageDenoise.dll'))) {
    throw 'Nested render runtime files were not preserved'
  }
  if (Test-Path (Join-Path $Resources 'render\inputs')) {
    throw 'Relative runtime source path leaked into the staged directory structure'
  }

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
