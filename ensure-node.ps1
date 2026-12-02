$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$runtimeRoot = Join-Path $repoRoot ".runtime"
$installDir = Join-Path $runtimeRoot "node"
$nodeExe = Join-Path $installDir "node.exe"

if (Test-Path $nodeExe) {
  Write-Host "Node.js is ready."
  exit 0
}

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }

Write-Host "Fetching Node.js release metadata..."
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$releases = Invoke-RestMethod -Uri "https://nodejs.org/dist/index.json"

$preferredMajor = 22
$release = $releases |
  Where-Object {
    $_.lts -and
    ([Version]$_.version.TrimStart("v")) -ge ([Version]"18.0.0") -and
    ([Version]$_.version.TrimStart("v")).Major -eq $preferredMajor -and
    ($_.files -contains "win-$arch-zip")
  } |
  Select-Object -First 1

if (-not $release) {
  $release = $releases |
    Where-Object {
      $_.lts -and
      ([Version]$_.version.TrimStart("v")) -ge ([Version]"18.0.0") -and
      ($_.files -contains "win-$arch-zip")
    } |
    Select-Object -First 1
}

if (-not $release) {
  throw "No suitable Node.js Windows package found."
}

$version = $release.version
$zipName = "node-$version-win-$arch.zip"
$zipPath = Join-Path $runtimeRoot $zipName
$extractDir = Join-Path $runtimeRoot "node-extract"
$downloadUrl = "https://nodejs.org/dist/$version/$zipName"

Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "Downloading Node.js: $version ($arch)"
Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath

Write-Host "Extracting Node.js..."
Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

$extractedDir = Get-ChildItem -LiteralPath $extractDir -Directory | Select-Object -First 1
if (-not $extractedDir) {
  throw "Could not extract the downloaded Node.js package."
}

Remove-Item -LiteralPath $installDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Get-ChildItem -LiteralPath $extractedDir.FullName -Force |
  Copy-Item -Destination $installDir -Recurse -Force
Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue

if (-not (Test-Path $nodeExe)) {
  throw "Node.js setup did not complete."
}

Write-Host "Node.js ready: $nodeExe"
