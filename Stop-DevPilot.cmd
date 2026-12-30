@echo off
setlocal
cd /d "%~dp0"
node scripts\launch.mjs stop
if errorlevel 1 (
  pause
  exit /b 1
)
docker compose stop
if errorlevel 1 pause
