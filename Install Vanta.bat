@echo off
title Install Vanta
rem Opens the installer. It shows what it will do, and downloads nothing before you press Install.
rem "Install Vanta.bat" -Text is the same without a window, and -DryRun only looks at this PC.
if not "%~1"=="" goto text
powershell -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0installer\window.ps1"
if not errorlevel 1 exit /b
rem The window couldn't open, so here is the same without it, in a console that can be seen.
start "Install Vanta" "%~f0" -Text
exit /b
:text
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\install.ps1" %*
echo.
pause
