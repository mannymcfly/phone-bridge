@echo off
REM Stops Phone Bridge from starting when you log in (and stops it now).
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Phone Bridge.lnk" 2>nul
call "%~dp0stop.bat"
echo Phone Bridge will no longer start automatically.
pause
