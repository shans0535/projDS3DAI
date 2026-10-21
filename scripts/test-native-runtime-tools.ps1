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
  [IO.File]::WriteAllBytes($Llama, [Text.Encoding]::UTF8.GetBytes('llama fixture'))
  [IO.File]::WriteAllBytes($Model, [Text.Encoding]::UTF8.GetBytes('model fixture'))
  [IO.File]::WriteAllBytes($Render, [Text.Encoding]::UTF8.GetBytes('render fixture'))

  & $StageScript `
    -LlamaCli $Llama `
    -AiModel $Model `
    -RenderWorker $Render `
    -RuntimeLicense 'MIT' `
    -RuntimeSource 'https://github.com/ggml-org/llama.cpp' `
    -ModelLicense 'Test-only fixture license' `
    -ModelSource 'local test fixture' `
    -RenderLicense 'Test-only fixture license' `
    -RenderSource 'local test fixture' `
    -ResourceRoot $Resources

  & $VerifyScript -RequireAi -RequireRender -ResourceRoot $Resources

  $Manifest = Get-Content (Join-Path $Resources 'runtime-manifest.json') -Raw | ConvertFrom-Json
  if (@($Manifest).Count -ne 6) { throw "Expected six staged metadata/artifact files, found $(@($Manifest).Count)" }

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
