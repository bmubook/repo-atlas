@echo off
setlocal
cd /d "%~dp0"
title RepoAtlas — SubQ Savant 1.4

where node >nul 2>nul
if errorlevel 1 (
  echo [RepoAtlas] Node.js 20+ is required to run RepoAtlas.
  echo Opening the official Node.js download page...
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

for /f "delims=v." %%v in ('node -v') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo [RepoAtlas] Found Node.js v%NODE_MAJOR%, but Node.js 20 or newer is required.
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

echo Starting RepoAtlas...
node cli.js start --app
if errorlevel 1 pause
