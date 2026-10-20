$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$Cache = Join-Path $Repository '.cache\occt'
$OuterArchive = Join-Path $Cache 'occt-combined-release-no-pch.zip'
$OuterDirectory = Join-Path $Cache '8.0.1'
$InnerArchive = Join-Path $OuterDirectory 'opencascade-8.0.1-vc14-64-combined.zip'
$Sdk = Join-Path $OuterDirectory 'sdk'
$ExpectedSha256 = 'afe36b6abcc7964d0f8b0404ccb16e7c1f6ddd8e43b450c865f7e7f092440e9d'
$Uri = 'https://github.com/Open-Cascade-SAS/OCCT/releases/download/V8.0.1/occt-combined-release-no-pch.zip'

New-Item -ItemType Directory -Force $Cache | Out-Null
if (-not (Test-Path $OuterArchive)) {
  Invoke-WebRequest -Uri $Uri -OutFile $OuterArchive
}
$ActualSha256 = (Get-FileHash $OuterArchive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($ActualSha256 -ne $ExpectedSha256) {
  throw "OCCT archive checksum mismatch: $ActualSha256"
}
if (-not (Test-Path $InnerArchive)) {
  Expand-Archive -Path $OuterArchive -DestinationPath $OuterDirectory -Force
}
$RequiredHeader = Join-Path $Sdk 'opencascade-8.0.1-vc14-64\inc\BRepPrimAPI_MakeBox.hxx'
if (-not (Test-Path $RequiredHeader)) {
  Expand-Archive -Path $InnerArchive -DestinationPath $Sdk -Force
}
if (-not (Test-Path $RequiredHeader)) { throw 'OCCT SDK extraction failed.' }
Write-Host "Verified OCCT 8.0.1 SDK at $Sdk"
