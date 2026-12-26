@echo off
setlocal
cd /d "%~dp0"
node home-server\cli.mjs admin
set result=%errorlevel%
pause
exit /b %result%
