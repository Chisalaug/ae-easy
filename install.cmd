@echo off
chcp 65001 >nul
setlocal
echo.
echo   AE EASY installer
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
