@echo off
setlocal

cd /d "%~dp0"

set "NODE_EXE="
for %%I in (node.exe) do (
  if not "%%~$PATH:I"=="" set "NODE_EXE=%%~$PATH:I"
)

if not defined NODE_EXE (
  if exist "%~dp0.runtime\node\node.exe" set "NODE_EXE=%~dp0.runtime\node\node.exe"
)

if not defined NODE_EXE (
  echo Node.js not found. Downloading a local Node.js runtime for first launch...
  echo.
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ensure-node.ps1"
  if errorlevel 1 (
    echo.
    echo Could not provision Node.js automatically. Check your internet connection or install Node.js 18+:
    echo https://nodejs.org/
    echo.
    pause
    exit /b 1
  )
  if exist "%~dp0.runtime\node\node.exe" set "NODE_EXE=%~dp0.runtime\node\node.exe"
)

if not defined NODE_EXE (
  echo Node.js not found. Please install Node.js 18 or newer:
  echo https://nodejs.org/
  echo.
  pause
  exit /b 1
)

set "PDFLATEX_PATH="
for %%I in (pdflatex.exe) do (
  if not "%%~$PATH:I"=="" set "PDFLATEX_PATH=%%~$PATH:I"
)

if not defined PDFLATEX_PATH (
  if exist "%~dp0.runtime\TinyTeX\bin\windows\pdflatex.exe" set "PDFLATEX_PATH=%~dp0.runtime\TinyTeX\bin\windows\pdflatex.exe"
)

if not defined PDFLATEX_PATH (
  echo pdflatex not found. Downloading a local TinyTeX distribution for first launch...
  echo This download is larger than Node.js and may take a minute.
  echo.
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ensure-tinytex.ps1"
  if errorlevel 1 (
    echo.
    echo Could not provision TinyTeX automatically. Check your internet connection or install TeX Live / MiKTeX:
    echo https://yihui.org/tinytex/
    echo.
    pause
    exit /b 1
  )
  if exist "%~dp0.runtime\TinyTeX\bin\windows\pdflatex.exe" set "PDFLATEX_PATH=%~dp0.runtime\TinyTeX\bin\windows\pdflatex.exe"
)

if not defined PDFLATEX_PATH (
  echo pdflatex not found. TeX Live, MiKTeX, or TinyTeX is required.
  echo.
  pause
  exit /b 1
)

for %%I in ("%PDFLATEX_PATH%") do set "TEX_BIN=%%~dpI"
set "PATH=%TEX_BIN%;%PATH%"

set "PORT=4173"
set "LOCAL_URL=http://localhost:%PORT%"
set "DATA_DIR=%~dp0data"

if not exist "%DATA_DIR%" mkdir "%DATA_DIR%" >nul 2>nul

powershell -NoProfile -ExecutionPolicy Bypass -Command "$conn = Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue; if ($conn) { foreach ($c in $conn) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 600 }" >nul 2>nul

echo Starting Berk Compile locally...
echo URL:   %LOCAL_URL%
echo Data:  %DATA_DIR%
echo LaTeX: %PDFLATEX_PATH%
echo.
echo Keep this window open while using the app.
echo Press Ctrl+C or close this window to stop the server.
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%LOCAL_URL%'"
"%NODE_EXE%" server.js

echo.
echo Server stopped.
pause
