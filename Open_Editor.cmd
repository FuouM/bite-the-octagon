@echo off
cd /d "%~dp0"
where bun >nul 2>nul
if errorlevel 1 (
  echo Install Bun 1.4 or later from https://bun.sh and reopen this file.
  pause
  exit /b 1
)
bun studio.ts
if errorlevel 1 pause
