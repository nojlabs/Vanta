@echo off
title Connect my devices
cd /d "%~dp0"
set "NODE=node"
if exist "parts\nodejs\node.exe" set "NODE=%~dp0parts\nodejs\node.exe"
"%NODE%" tools\connect.mjs %*
echo.
pause
