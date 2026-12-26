@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" (
  node home-server\skipdb.mjs --update
) else (
  node home-server\skipdb.mjs "%~1"
)
set result=%errorlevel%
if not "%result%"=="0" pause
exit /b %result%
