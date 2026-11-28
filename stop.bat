@echo off
REM Stops the Phone Bridge server (whatever is listening on its port).
set PORT=8787
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"0\.0\.0\.0:%PORT% .*LISTENING"') do (
  taskkill /PID %%p /F >nul && echo Phone Bridge stopped.
  goto :eof
)
echo Phone Bridge isn't running.
