@echo off
setlocal
cd /d "%~dp0"
node scripts\validator.mjs
pause
