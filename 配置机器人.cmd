@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "QQ Codex.exe" (
  start "" "QQ Codex.exe"
  popd
  exit /b 0
)
call scripts\launch.cmd setup
set "result=%ERRORLEVEL%"
popd
pause
exit /b %result%
