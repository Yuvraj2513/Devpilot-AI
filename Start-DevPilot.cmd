@echo off
setlocal
cd /d "%~dp0"
node scripts\launch.mjs start
if errorlevel 1 pause
