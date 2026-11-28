@echo off
title Phone Bridge
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install --omit=dev
)
node server.js
pause
