@echo off
rem TikTok Card Game - run / install (Windows). Double-click, or: run.bat [doctor^|setup^|tiktok^|studio-check^|assets^|test^|repair] [--option]
setlocal
set "TCGCMD=%~1"
set "EXTRA=%~2"
if defined EXTRA set "EXTRA=%EXTRA:-=%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run.ps1" -Command "%TCGCMD%" -Extra "%EXTRA%"
set "RC=%ERRORLEVEL%"
if "%TCGCMD%"=="" pause
exit /b %RC%
