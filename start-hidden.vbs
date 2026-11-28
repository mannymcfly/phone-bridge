' Starts Phone Bridge in the background with no window.
' Output goes to data\server.log. Use stop.bat to stop it.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
If Not fso.FolderExists(dir & "\data") Then fso.CreateFolder(dir & "\data")
If Not fso.FolderExists(dir & "\node_modules") Then sh.Run "cmd /c npm install --omit=dev", 0, True
sh.Run "cmd /c node server.js >> ""data\server.log"" 2>&1", 0, False
