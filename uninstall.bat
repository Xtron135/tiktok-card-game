@echo off
rem TikTok Card Game - uninstall (Windows). Double-click, or: uninstall.bat [--keep^|--clean]
setlocal
set "MODE=%~1"
if defined MODE set "MODE=%MODE:-=%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall.ps1" -Mode "%MODE%"
set "RC=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %RC%
