param(
  [switch]$RequireAiModel
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$Resources = Join-Path $Repository 'src-tauri\resources'
$Python = Join-Path $Repository '.venv\Scripts\python.exe'
if (-not (Test-Path $Python -PathType Leaf)) { $Python = 'python' }

function Invoke-Gate {
  param(
    [string]$Name,
    [scriptblock]$Command
  )
  Write-Host "`n==> $Name"
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
}

Push-Location $Repository
try {
  Invoke-Gate 'Native runtime integrity' {
    & powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-native-runtimes.ps1 -RequireGeometry -RequireRender
  }

  Invoke-Gate 'Project persistence, PDF, OCCT, render, and AI native contracts' {
    & cargo test --manifest-path src-tauri\Cargo.toml
  }

  Invoke-Gate 'IFC4 export/import round trip' {
    & $Python -m unittest discover -s services\bim -p 'test_*.py'
  }

  Invoke-Gate 'Frontend geometry, render, project, and AI transactions' {
    & npm.cmd test -- --run `
      src\geometry-client.test.ts `
      src\evaluated-geometry.test.ts `
      src\project-document.test.ts `
      src\render-scene.test.ts `
      src\render-qualification.test.ts `
      src\model-command.test.ts `
      src\ai-context.test.ts `
      src\store.test.ts
  }

  $RenderWorker = Join-Path $Resources 'render\formai-render-worker.exe'
  $LuxCore = Join-Path $Resources 'render\luxcoreconsole.exe'
  Invoke-Gate 'Staged LuxCore render adapter' {
    & node scripts\smoke-native-runtimes.mjs --render-worker $RenderWorker --luxcore-console $LuxCore
  }

  $AiModel = Join-Path $Resources 'ai\model\assistant.gguf'
  if (Test-Path $AiModel -PathType Leaf) {
    $Llama = Join-Path $Resources 'ai\vulkan\llama-cli.exe'
    if (-not (Test-Path $Llama -PathType Leaf)) {
      $Llama = Join-Path $Resources 'ai\cpu\llama-cli.exe'
    }
    Invoke-Gate 'Staged local AI transaction adapter' {
      & node scripts\smoke-native-runtimes.mjs --llama-cli $Llama --ai-model $AiModel
    }
  } elseif ($RequireAiModel) {
    throw 'Local AI model is required but src-tauri\resources\ai\model\assistant.gguf is not installed'
  } else {
    Write-Warning 'Local AI model is not installed; validated the AI transaction boundary with native Rust and frontend tests. Re-run with -RequireAiModel for release qualification.'
  }

  Write-Host "`nDesktop acceptance passed."
} finally {
  Pop-Location
}
