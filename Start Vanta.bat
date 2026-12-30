@echo off
rem The window is named after the folder, so two copies of Vanta can be told apart.
for %%I in ("%~dp0.") do title %%~nxI
rem Turns Vanta and its chat engine on, then opens it. Close this window to turn both off.
rem "Start Vanta.bat quiet" opens no page and writes its messages to local\app.log.
cd /d "%~dp0"
set "NODE=node"
if exist "parts\nodejs\node.exe" set "NODE=%~dp0parts\nodejs\node.exe"
if not exist "local\config.json" (
  if not exist "local" mkdir local
  copy config.example.json local\config.json >nul
)
set "PORT=4350"
for /f %%a in ('call "%NODE%" tools\address.mjs') do set "PORT=%%a"
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort %PORT% -ErrorAction SilentlyContinue) { exit 0 }; exit 1"
if not errorlevel 1 (
  if /i not "%~1"=="quiet" start "" "http://localhost:%PORT%"
  exit /b
)
set "ENGINE="
if exist "local\engine-port.txt" set /p ENGINE=<"local\engine-port.txt"
if defined ENGINE if exist "parts\llama-swap\llama-swap.exe" start "" /b "parts\llama-swap\llama-swap.exe" -config "local\engine.yaml" -listen 127.0.0.1:%ENGINE% > "local\engine.log" 2>&1
if /i "%~1"=="quiet" (
  "%NODE%" app/start.mjs >> local\app.log 2>&1 & exit /b
)
start "" /b powershell -NoProfile -Command "Start-Sleep 2; Start-Process 'http://localhost:%PORT%'"
rem An update can replace this file while it runs, so nothing may come after this line.
"%NODE%" app/start.mjs & pause & exit /b
