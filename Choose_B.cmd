@echo off
cd /d "%~dp0"
bun choose.ts B
if errorlevel 1 pause
