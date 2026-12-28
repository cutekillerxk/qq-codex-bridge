@echo off
setlocal
pushd "%~dp0" || exit /b 1
call scripts\launch.cmd local
set "result=%ERRORLEVEL%"
popd
if not "%result%"=="0" pause
exit /b %result%
