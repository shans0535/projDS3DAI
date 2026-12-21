$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$BuildOutput = Join-Path $Repository 'native\geometry-occt\build\Release'
$SdkRoot = Join-Path $Repository '.cache\occt\8.0.1\sdk'
$Stage = Join-Path $Repository 'src-tauri\resources\geometry-occt'
$RuntimeFiles = @(
  'formai-geometry-occt.exe',
  'TKernel.dll', 'TKMath.dll', 'TKG2d.dll', 'TKG3d.dll', 'TKGeomBase.dll',
  'TKBRep.dll', 'TKGeomAlgo.dll', 'TKTopAlgo.dll', 'TKPrim.dll', 'TKBO.dll',
  'TKBool.dll', 'TKShHealing.dll', 'TKMesh.dll', 'TKOffset.dll', 'TKFillet.dll', 'tbb12.dll', 'jemalloc.dll'
)

if (-not (Test-Path (Join-Path $BuildOutput 'formai-geometry-occt.exe'))) {
  throw 'The Release geometry worker is missing. Run scripts/build-geometry-occt.ps1 first.'
}
New-Item -ItemType Directory -Force $Stage | Out-Null
Get-ChildItem $Stage -File -ErrorAction SilentlyContinue | Remove-Item -Force
foreach ($File in $RuntimeFiles) {
  $Source = Join-Path $BuildOutput $File
  if (-not (Test-Path $Source)) { throw "Required geometry runtime is missing: $File" }
  Copy-Item $Source $Stage -Force
}

$OcctLicense = Join-Path $SdkRoot 'opencascade-8.0.1-vc14-64\LICENSE_LGPL_21.txt'
$OcctException = Join-Path $SdkRoot 'opencascade-8.0.1-vc14-64\OCCT_LGPL_EXCEPTION.txt'
$TbbLicense = Join-Path $SdkRoot '3rdparty-vc14-64\tbb-2021.13.0-x64\LICENSE.txt'
$JemallocRoot = Join-Path $SdkRoot '3rdparty-vc14-64\jemalloc-vc14-64'
$JemallocLicense = Join-Path $JemallocRoot 'share\jemalloc\copyright'
$JemallocSpdx = Join-Path $JemallocRoot 'share\jemalloc\vcpkg.spdx.json'
$JemallocControl = Join-Path $JemallocRoot 'CONTROL'
$Notices = Join-Path $Repository 'THIRD_PARTY_NOTICES.txt'
$RequiredNotices = @($OcctLicense, $OcctException, $TbbLicense, $JemallocLicense, $JemallocSpdx, $JemallocControl, $Notices)
foreach ($Notice in $RequiredNotices) {
  if (-not (Test-Path $Notice)) { throw "Required geometry notice is missing: $Notice" }
}
Copy-Item $OcctLicense (Join-Path $Stage 'OCCT-LGPL-2.1.txt') -Force
Copy-Item $OcctException (Join-Path $Stage 'OCCT-LGPL-EXCEPTION-1.0.txt') -Force
Copy-Item $TbbLicense (Join-Path $Stage 'TBB-LICENSE.txt') -Force
Copy-Item $JemallocLicense (Join-Path $Stage 'JEMALLOC-LICENSE.txt') -Force
Copy-Item $JemallocSpdx (Join-Path $Stage 'JEMALLOC-SPDX.json') -Force
Copy-Item $JemallocControl (Join-Path $Stage 'JEMALLOC-PACKAGE.txt') -Force
Copy-Item $Notices (Join-Path $Stage 'THIRD_PARTY_NOTICES.txt') -Force

$Manifest = Get-ChildItem $Stage -File | Sort-Object Name | ForEach-Object {
  [pscustomobject]@{
    name = $_.Name
    bytes = $_.Length
    sha256 = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  }
}
$Manifest | ConvertTo-Json | Set-Content (Join-Path $Stage 'manifest.json') -Encoding UTF8
Write-Host "Staged $($RuntimeFiles.Count) geometry runtime files at $Stage"
