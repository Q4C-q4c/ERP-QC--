@echo off
rem Internal helper: start QC local server silently (called hidden by scripts\start-qc-hidden.vbs)
setlocal
cd /d "%~dp0.."
set "NODE_EXE="
if exist "runtime\node.exe" set "NODE_EXE=%CD%\runtime\node.exe"
if not defined NODE_EXE (
  where node >nul 2>nul
  if errorlevel 1 exit /b 2
  set "NODE_EXE=node.exe"
)
if not exist "dist\index.html" exit /b 3
"%NODE_EXE%" "scripts\qc-server.mjs" >> "%TEMP%\qc-server.log" 2>&1
