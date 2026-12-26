$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent $PSScriptRoot
$Cache = Join-Path $Repository '.cache\occt'
$OuterArchive = Join-Path $Cache 'occt-combined-release-no-pch.zip'
$OuterDirectory = Join-Path $Cache '8.0.1'
$InnerArchive = Join-Path $OuterDirectory 'opencascade-8.0.1-vc14-64-combined.zip'
$Sdk = Join-Path $OuterDirectory 'sdk'
$ExpectedSha256 = 'afe36b6abcc7964d0f8b0404ccb16e7c1f6ddd8e43b450c865f7e7f092440e9d'
$ExpectedBytes = 257767212
$Uri = 'https://github.com/Open-Cascade-SAS/OCCT/releases/download/V8.0.1/occt-combined-release-no-pch.zip'

New-Item -ItemType Directory -Force $Cache | Out-Null
function Test-Archive {
  param([string]$Path)
  (Test-Path $Path) -and
    (Get-FileHash $Path -Algorithm SHA256).Hash.ToLowerInvariant() -eq $ExpectedSha256
}

if (-not (Test-Archive $OuterArchive)) {
  # Download beside the archive, so a stopped download is never mistaken for it.
  $Partial = "$OuterArchive.partial"
  $Attempt = 0
  while (-not (Test-Archive $Partial)) {
    if ($Attempt -eq 4) {
      throw 'OCCT could not be downloaded with the expected checksum. Run this script again to retry.'
    }
    if ($Attempt) { Start-Sleep -Seconds (5 * $Attempt) }
    $Attempt += 1
    # A full-size file with the wrong checksum is damaged and cannot be continued.
    if ((Test-Path $Partial) -and (Get-Item $Partial).Length -ge $ExpectedBytes) {
      Remove-Item $Partial -Force
    }
    Write-Host "Downloading OCCT 8.0.1 (246 MB), attempt $Attempt of 4"
    # Gives up on a stalled transfer; the next attempt continues where it stopped.
    & curl.exe --fail --location --continue-at - --connect-timeout 30 `
      --speed-limit 10000 --speed-time 30 --output $Partial $Uri
    if ($LASTEXITCODE -ne 0) { Write-Host "curl stopped with exit code $LASTEXITCODE" }
  }
  Move-Item $Partial $OuterArchive -Force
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
