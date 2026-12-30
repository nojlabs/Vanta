@echo off
title Install Vanta
rem Shows what it will do and asks before anything big. "Install Vanta.bat" -DryRun only looks and downloads nothing.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\install.ps1" %*
echo.
pause
