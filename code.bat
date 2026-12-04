@echo off
setlocal
cd /d "%~dp0"
node home-server\cli.mjs code %*
set result=%errorlevel%
echo.
pause
exit /b %result%
