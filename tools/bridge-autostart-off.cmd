@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-bridge-autostart.ps1" -Disable
pause
