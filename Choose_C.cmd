@echo off
cd /d "%~dp0"
bun choose.ts C
if errorlevel 1 pause
