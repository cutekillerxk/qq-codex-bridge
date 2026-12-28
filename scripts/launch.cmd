@echo off
setlocal
chcp 65001 >nul
title QQ x Codex
where.exe node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24.12 or newer from https://nodejs.org/
  exit /b 1
)
node.exe -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>24||(major===24&&minor>=12)?0:1)"
if errorlevel 1 (
  echo Please upgrade to Node.js 24.12 or newer.
  exit /b 1
)
if not exist "node_modules\@tencent-connect\qqbot-nodejs\dist\index.js" (
  echo Installing locked runtime dependencies...
  call npm.cmd ci --omit=dev --ignore-scripts --no-fund --no-audit
  if errorlevel 1 exit /b 1
)
node.exe src\main.ts %1
exit /b %ERRORLEVEL%
