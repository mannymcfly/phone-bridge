@echo off
REM Makes Phone Bridge start in the background (no window) every time you log in,
REM and starts it right now. Undo with uninstall-startup.bat.
cd /d "%~dp0"
powershell -NoProfile -Command ^
  "$q = [char]34;" ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Phone Bridge.lnk');" ^
  "$s.TargetPath = $env:SystemRoot + '\System32\wscript.exe';" ^
  "$s.Arguments = $q + '%~dp0start-hidden.vbs' + $q;" ^
  "$s.WorkingDirectory = '%~dp0';" ^
  "$s.Description = 'Phone Bridge - share between iPhone and PC';" ^
  "$s.Save()"
call stop.bat >nul
wscript.exe "%~dp0start-hidden.vbs"
echo.
echo Phone Bridge is running in the background and will start automatically when you log in.
echo Open http://localhost:8787 to use it.
pause
