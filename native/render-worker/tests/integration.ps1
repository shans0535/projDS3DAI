param(
  [Parameter(Mandatory = $true)][string]$Worker,
  [Parameter(Mandatory = $true)][string]$FakeConsole,
  [Parameter(Mandatory = $true)][string]$Scene
)
$ErrorActionPreference = 'Stop'
$Workspace = Join-Path ([IO.Path]::GetTempPath()) ('formai-render-worker-' + [Guid]::NewGuid())
try {
  New-Item -ItemType Directory -Force $Workspace | Out-Null
  $Output = Join-Path $Workspace 'result.png'
  $env:FORMAI_FAKE_LUXCORE_FAIL_GPU = '1'
  $Events = @(& $Worker --scene $Scene --output $Output --luxcore-console $FakeConsole --backend auto)
  Remove-Item Env:FORMAI_FAKE_LUXCORE_FAIL_GPU -ErrorAction SilentlyContinue
  if ($LASTEXITCODE -ne 0) { throw "Worker exited with $LASTEXITCODE" }
  $Progress = @($Events | ForEach-Object { $_ | ConvertFrom-Json })
  if ($Progress.Count -lt 5 -or $Progress[0].stage -ne 'preparing' -or $Progress[-1].stage -ne 'complete') { throw 'Structured progress protocol is incomplete' }
  $Preview = @($Progress | Where-Object { $_.stage -eq 'preview' })
  if ($Preview.Count -lt 1 -or -not (Test-Path $Preview[-1].imagePath)) { throw 'Intermediate image progress is missing' }
  if ($Progress[-1].imagePath -ne $Output -or $Progress[-1].sampleCount -ne 16) { throw 'Completed image progress metadata is incorrect' }
  $Bytes = [IO.File]::ReadAllBytes($Output)
  $Signature = [byte[]](137, 80, 78, 71, 13, 10, 26, 10)
  if ($Bytes.Length -le 8 -or (Compare-Object $Signature $Bytes[0..7])) { throw 'Worker did not hand off a PNG' }
  $Config = Get-Content (Join-Path $Workspace 'luxcore-job\render.cfg') -Raw
  $LuxScene = Get-Content (Join-Path $Workspace 'luxcore-job\scene.scn') -Raw
  if ($Config -notmatch 'INTEL_OIDN' -or $Config -notmatch 'batch\.haltspp = 16' -or $Config -notmatch 'batch\.periodicsave = 1' -or $Config -notmatch 'renderengine\.type = PATHCPU') { throw 'CPU fallback config is incomplete' }
  if ($Config -notmatch 'film\.outputs\.1\.type = ALBEDO' -or $Config -notmatch 'film\.outputs\.2\.type = AVG_SHADING_NORMAL' -or $Config -notmatch 'film\.outputs\.3\.type = DEPTH') { throw 'Renderer-neutral AOV mapping is incomplete' }
  if (-not (Test-Path (Join-Path $Workspace 'luxcore-job\luxcore-gpu.log'))) { throw 'GPU attempt diagnostics are missing' }
  if ($LuxScene -notmatch 'inlinedmesh' -or $LuxScene -notmatch '\.uvs = ' -or $LuxScene -notmatch 'type = archglass' -or $LuxScene -notmatch 'scene\.lights\.formai_sun') { throw 'Schema-v3 scene translation is incomplete' }
  Write-Host 'Render worker integration test passed.'
} finally {
  Remove-Item $Workspace -Recurse -Force -ErrorAction SilentlyContinue
}
