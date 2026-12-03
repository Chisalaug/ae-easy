@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\tools\ae-render.ps1" %*
