@echo off
setlocal
title QC ERP
cd /d "%~dp0"

rem ---- locate Node.js: bundled runtime first, then system Node ----
set "NODE_EXE="
if exist "runtime\node.exe" set "NODE_EXE=%CD%\runtime\node.exe"
if not defined NODE_EXE (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js not found. Please install Node.js LTS from https://nodejs.org or run npm install.
    pause
    exit /b 1
  )
  set "NODE_EXE=node.exe"
)

rem ---- already running? just open the browser ----
curl -s --max-time 1 http://127.0.0.1:4173/__qc/ping 2>nul | findstr /c:"qc" >nul 2>nul
if not errorlevel 1 (
  echo QC ERP is already running. Opening browser...
  start "" "http://localhost:4173/"
  exit /b 0
)

rem ---- build if dist is missing ----
if not exist "dist\index.html" (
  echo dist not found, building...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build failed.
    pause
    exit /b 1
  )
)

rem ---- start local service, then open browser ----
echo Starting QC ERP at http://localhost:4173/
echo Close the browser tab to stop the service automatically (or press Ctrl+C here).
start "" "http://localhost:4173/"
"%NODE_EXE%" "scripts\qc-server.mjs"
echo.
echo Server stopped.
pause
