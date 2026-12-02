$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$runtimeRoot = Join-Path $repoRoot ".runtime"
$installDir = Join-Path $runtimeRoot "TinyTeX"
$pdflatexExe = Join-Path $installDir "bin\windows\pdflatex.exe"

if (Test-Path $pdflatexExe) {
  Write-Host "TinyTeX is ready."
  exit 0
}

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null

$bundle = if ($env:TINYTEX_INSTALLER) { $env:TINYTEX_INSTALLER } else { "TinyTeX" }
$extractDir = Join-Path $runtimeRoot "tinytex-extract"

Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $extractDir | Out-Null

try {
  Write-Host "Fetching TinyTeX release metadata..."
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $headers = @{ "User-Agent" = "BerkCompileLocalSetup" }
  $release = Invoke-RestMethod -Uri "https://api.github.com/repos/rstudio/tinytex-releases/releases/latest" -Headers $headers
  $assetName = "$bundle-windows-$($release.tag_name).exe"
  $asset = $release.assets | Where-Object { $_.name -eq $assetName } | Select-Object -First 1

  if (-not $asset) {
    $asset = $release.assets |
      Where-Object { $_.name -match "^$([regex]::Escape($bundle))-windows-.*\.exe$" } |
      Select-Object -First 1
  }

  if (-not $asset) {
    throw "No suitable TinyTeX Windows package found."
  }

  $downloadPath = Join-Path $runtimeRoot $asset.name
  Remove-Item -LiteralPath $downloadPath -Force -ErrorAction SilentlyContinue

  Write-Host "Downloading TinyTeX: $($asset.name)"
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $downloadPath

  Write-Host "Extracting TinyTeX..."
  Push-Location $extractDir
  try {
    & $downloadPath -y
    if ($LASTEXITCODE -ne 0) {
      throw "Could not extract TinyTeX archive."
    }
  } finally {
    Pop-Location
  }

  $extractedTinyTeX = Join-Path $extractDir "TinyTeX"
  if (-not (Test-Path $extractedTinyTeX)) {
    throw "TinyTeX directory was not found in the archive."
  }

  Remove-Item -LiteralPath $installDir -Recurse -Force -ErrorAction SilentlyContinue
  Move-Item -LiteralPath $extractedTinyTeX -Destination $installDir
  Remove-Item -LiteralPath $downloadPath -Force -ErrorAction SilentlyContinue

  if (-not (Test-Path $pdflatexExe)) {
    throw "pdflatex was not found after extraction."
  }

  & $pdflatexExe --version | Select-Object -First 1
  Write-Host "TinyTeX ready: $pdflatexExe"
} finally {
  Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
}
