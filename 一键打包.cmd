@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\package-windows.ps1"
set "BUILD_RESULT=%ERRORLEVEL%"
if not "%MEMORY_VAULT_BUILD_NO_PAUSE%"=="1" pause
exit /b %BUILD_RESULT%
