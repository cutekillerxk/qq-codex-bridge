@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "QQ Codex.exe" (
  start "" "QQ Codex.exe"
  popd
  exit /b 0
)
call scripts\launch.cmd start
set "result=%ERRORLEVEL%"
popd
if not "%result%"=="0" pause
exit /b %result%
