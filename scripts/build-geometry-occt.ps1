param(
  [ValidateSet('Debug', 'Release')]
  [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$OcctRoot = Join-Path $Repository '.cache\occt\8.0.1\sdk\opencascade-8.0.1-vc14-64'
$Cmake = 'C:\Program Files\Microsoft Visual Studio\18\Community\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
if (-not (Test-Path $Cmake)) {
  $Cmake = 'C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
}
if (-not (Test-Path $Cmake)) { throw 'Visual Studio CMake was not found.' }
if (-not (Test-Path (Join-Path $OcctRoot 'inc\BRepPrimAPI_MakeBox.hxx'))) {
  throw 'OCCT 8.0.1 SDK is missing. Run scripts/setup-geometry-occt.ps1 first.'
}

$Source = Join-Path $Repository 'native\geometry-occt'
$Build = Join-Path $Source 'build'
& $Cmake -S $Source -B $Build -G 'Visual Studio 18 2026' -A x64 "-DOCCT_ROOT=$($OcctRoot -replace '\\','/')"
if ($LASTEXITCODE -ne 0) { throw 'CMake configuration failed.' }
& $Cmake --build $Build --config $Configuration --parallel
if ($LASTEXITCODE -ne 0) { throw 'Native geometry build failed.' }

$Output = Join-Path $Build $Configuration
$OcctBin = Join-Path $OcctRoot 'win64\vc14\bin'
$RuntimeDlls = @(
  'TKernel.dll', 'TKMath.dll', 'TKG2d.dll', 'TKG3d.dll', 'TKGeomBase.dll',
  'TKBRep.dll', 'TKGeomAlgo.dll', 'TKTopAlgo.dll', 'TKPrim.dll', 'TKBO.dll',
  'TKBool.dll', 'TKShHealing.dll', 'TKMesh.dll'
)
foreach ($Dll in $RuntimeDlls) {
  Copy-Item (Join-Path $OcctBin $Dll) $Output -Force
}
$ThirdParty = Join-Path (Split-Path -Parent $OcctRoot) '3rdparty-vc14-64'
Copy-Item (Join-Path $ThirdParty 'tbb-2021.13.0-x64\bin\tbb12.dll') $Output -Force
Copy-Item (Join-Path $ThirdParty 'jemalloc-vc14-64\bin\jemalloc.dll') $Output -Force
$Ctest = Join-Path (Split-Path -Parent $Cmake) 'ctest.exe'
& $Ctest --test-dir $Build -C $Configuration --output-on-failure
if ($LASTEXITCODE -ne 0) { throw 'Native geometry tests failed.' }
Write-Host "Geometry worker ready at $Output"
