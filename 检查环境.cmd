@echo off
setlocal
pushd "%~dp0" || exit /b 1
call scripts\launch.cmd doctor
set "result=%ERRORLEVEL%"
popd
pause
exit /b %result%
