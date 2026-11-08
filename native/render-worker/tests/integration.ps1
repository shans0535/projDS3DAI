param(
  [Parameter(Mandatory = $true)][string]$Worker,
  [Parameter(Mandatory = $true)][string]$FakeConsole,
  [Parameter(Mandatory = $true)][string]$Scene
)
$ErrorActionPreference = 'Stop'
$Workspace = Join-Path ([IO.Path]::GetTempPath()) ('formai-render-worker-' + [Guid]::NewGuid())
function Assert-WorkerFailure {
  param(
    [string[]]$Arguments,
    [string]$Pattern,
    [string]$Description
  )
  $PreviousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $FailureOutput = @(& $Worker @Arguments 2>&1)
  $ExitCode = $LASTEXITCODE
  $ErrorActionPreference = $PreviousErrorActionPreference
  if ($ExitCode -eq 0 -or ($FailureOutput -join "`n") -notmatch $Pattern) {
    throw "$Description was not rejected with the expected diagnostic"
  }
}
try {
  New-Item -ItemType Directory -Force $Workspace | Out-Null
  $Output = Join-Path $Workspace 'result.png'
  $env:FORMAI_FAKE_LUXCORE_FAIL_GPU = '1'
  $Events = @(& $Worker --scene $Scene --output $Output --luxcore-console $FakeConsole --backend auto)
  Remove-Item Env:FORMAI_FAKE_LUXCORE_FAIL_GPU -ErrorAction SilentlyContinue
  if ($LASTEXITCODE -ne 0) { throw "Worker exited with $LASTEXITCODE" }
  $Progress = @($Events | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.type -eq 'progress' })
  if ($Progress.Count -lt 5 -or $Progress[0].stage -ne 'preparing' -or $Progress[-1].stage -ne 'complete') { throw 'Structured progress protocol is incomplete' }
  $Preview = @($Progress | Where-Object { $_.stage -eq 'preview' })
  if ($Preview.Count -lt 1 -or -not (Test-Path $Preview[-1].imagePath)) { throw 'Intermediate image progress is missing' }
  if ($Progress[-1].imagePath -ne $Output -or $Progress[-1].sampleCount -ne 16) { throw 'Completed image progress metadata is incorrect' }
  $Result = @($Events | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.type -eq 'result' })
  if ($Result.Count -ne 1 -or $Result[0].actualBackend -ne 'cpu' -or -not $Result[0].fallbackReason) { throw 'Backend fallback result metadata is missing' }
  foreach ($Aov in @('albedo', 'normal', 'depth')) {
    if (-not (Test-Path (Join-Path $Workspace "luxcore-job\aov-$Aov.exr"))) { throw "AOV output is missing: $Aov" }
  }
  $Bytes = [IO.File]::ReadAllBytes($Output)
  $Signature = [byte[]](137, 80, 78, 71, 13, 10, 26, 10)
  if ($Bytes.Length -le 8 -or (Compare-Object $Signature $Bytes[0..7])) { throw 'Worker did not hand off a PNG' }
  $Config = Get-Content (Join-Path $Workspace 'luxcore-job\render.cfg') -Raw
  $LuxScene = Get-Content (Join-Path $Workspace 'luxcore-job\scene.scn') -Raw
  if ($Config -notmatch 'INTEL_OIDN' -or $Config -notmatch 'batch\.haltspp = 16' -or $Config -notmatch 'batch\.periodicsave = 1' -or $Config -notmatch 'renderengine\.type = PATHCPU') { throw 'CPU fallback config is incomplete' }
  if ($Config -notmatch 'film\.outputs\.1\.type = ALBEDO' -or $Config -notmatch 'film\.outputs\.2\.type = AVG_SHADING_NORMAL' -or $Config -notmatch 'film\.outputs\.3\.type = DEPTH') { throw 'Renderer-neutral AOV mapping is incomplete' }
  if (-not (Test-Path (Join-Path $Workspace 'luxcore-job\luxcore-gpu.log'))) { throw 'GPU attempt diagnostics are missing' }
  if ($LuxScene -notmatch 'inlinedmesh' -or $LuxScene -notmatch '\.uvs = ' -or $LuxScene -notmatch 'type = archglass' -or $LuxScene -notmatch 'interiorior = 1\.52' -or $LuxScene -notmatch 'type = twosided' -or $LuxScene -notmatch 'clearcoat = 0\.2' -or $LuxScene -notmatch 'emission\.gain = 2 2 2' -or $LuxScene -notmatch 'scene\.lights\.formai_sun' -or $LuxScene -notmatch 'scene\.lights\.light_lobby_point_0\.type = point' -or $LuxScene -notmatch 'scene\.lights\.light_lobby_spot_1\.type = spot' -or $LuxScene -notmatch 'coneangle = ' -or $LuxScene -notmatch 'scene\.materials\.light_lobby_area_2_emitter\.emission\.power = 20') { throw 'Schema-v5 production material and physical-light translation is incomplete' }

  $MalformedScene = Join-Path $Workspace 'malformed.json'
  Set-Content $MalformedScene '{not-json' -Encoding UTF8
  Assert-WorkerFailure @('--scene', $MalformedScene, '--output', (Join-Path $Workspace 'malformed.png'), '--luxcore-console', $FakeConsole) 'Invalid scene JSON' 'Malformed scene'
  Assert-WorkerFailure @('--scene', (Join-Path $Workspace 'missing.json'), '--output', (Join-Path $Workspace 'missing.png'), '--luxcore-console', $FakeConsole) 'unable to open scene|filesystem error|file_size:.*cannot find' 'Missing scene'
  Assert-WorkerFailure @('--scene', $Scene, '--output', (Join-Path $Workspace 'missing-console.png'), '--luxcore-console', (Join-Path $Workspace 'missing-console.exe'), '--backend', 'cpu') 'luxcoreconsole.exe is missing' 'Missing renderer'

  $env:FORMAI_FAKE_LUXCORE_SKIP_OUTPUT = '1'
  Assert-WorkerFailure @('--scene', $Scene, '--output', (Join-Path $Workspace 'missing-output.png'), '--luxcore-console', $FakeConsole, '--backend', 'cpu') 'did not produce a valid PNG' 'Missing renderer output'
  Remove-Item Env:FORMAI_FAKE_LUXCORE_SKIP_OUTPUT -ErrorAction SilentlyContinue

  $UnicodeRoot = Join-Path $Workspace ('qualification-' + ('long-path-' * 4) + '日本語')
  New-Item -ItemType Directory -Force $UnicodeRoot | Out-Null
  $UnicodeOutput = Join-Path $UnicodeRoot 'résultat.png'
  $UnicodeEvents = @(& $Worker --scene $Scene --output $UnicodeOutput --luxcore-console $FakeConsole --backend cpu)
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $UnicodeOutput)) { throw 'Long non-ASCII output path qualification failed' }
  if (-not ($UnicodeEvents | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.type -eq 'result' })) { throw 'Long non-ASCII path run omitted result metadata' }

  Write-Host 'Render worker integration and fault tests passed.'
} finally {
  Remove-Item $Workspace -Recurse -Force -ErrorAction SilentlyContinue
}
