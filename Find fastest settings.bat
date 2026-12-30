@echo off
title Find fastest settings
cd /d "%~dp0"
set "NODE=node"
if exist "parts\nodejs\node.exe" set "NODE=%~dp0parts\nodejs\node.exe"
"%NODE%" tools\tune-model.mjs
echo.
pause
