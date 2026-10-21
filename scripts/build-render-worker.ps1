param(
  [ValidateSet('Debug', 'Release')]
  [string]$Configuration = 'Release'
)
$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$Cmake = 'C:\Program Files\Microsoft Visual Studio\18\Community\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
if (-not (Test-Path $Cmake)) {
  $Cmake = 'C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
}
if (-not (Test-Path $Cmake)) { throw 'Visual Studio CMake was not found.' }
$Source = Join-Path $Repository 'native\render-worker'
$Build = Join-Path $Source 'build'
& $Cmake -S $Source -B $Build -G 'Visual Studio 18 2026' -A x64
if ($LASTEXITCODE -ne 0) { throw 'Render worker CMake configuration failed.' }
& $Cmake --build $Build --config $Configuration --parallel
if ($LASTEXITCODE -ne 0) { throw 'Render worker build failed.' }
$Ctest = Join-Path (Split-Path -Parent $Cmake) 'ctest.exe'
& $Ctest --test-dir $Build -C $Configuration --output-on-failure
if ($LASTEXITCODE -ne 0) { throw 'Render worker tests failed.' }
Write-Host "Render worker ready at $(Join-Path $Build $Configuration)"
