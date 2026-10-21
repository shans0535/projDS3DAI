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
  & $Worker --scene $Scene --output $Output --luxcore-console $FakeConsole
  if ($LASTEXITCODE -ne 0) { throw "Worker exited with $LASTEXITCODE" }
  $Bytes = [IO.File]::ReadAllBytes($Output)
  $Signature = [byte[]](137, 80, 78, 71, 13, 10, 26, 10)
  if ($Bytes.Length -le 8 -or (Compare-Object $Signature $Bytes[0..7])) { throw 'Worker did not hand off a PNG' }
  $Config = Get-Content (Join-Path $Workspace 'luxcore-job\render.cfg') -Raw
  $LuxScene = Get-Content (Join-Path $Workspace 'luxcore-job\scene.scn') -Raw
  if ($Config -notmatch 'INTEL_OIDN' -or $Config -notmatch 'batch\.haltspp = 16') { throw 'Preview config is incomplete' }
  if ($LuxScene -notmatch 'inlinedmesh' -or $LuxScene -notmatch 'scene\.lights\.formai_sun') { throw 'Scene translation is incomplete' }
  Write-Host 'Render worker integration test passed.'
} finally {
  Remove-Item $Workspace -Recurse -Force -ErrorAction SilentlyContinue
}
