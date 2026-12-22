@echo off
cd /d "%~dp0"
bun choose.ts A
if errorlevel 1 pause
