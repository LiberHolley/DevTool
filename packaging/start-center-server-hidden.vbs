Dim fso, sh, base, py, main, backupDir, logDir
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
backupDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\DevToolCenter\backups"
logDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\DevToolCenter\log"
sh.Environment("Process")("CENTER_BACKUP_DIR") = backupDir
sh.Environment("Process")("CENTER_LOG_DIR") = logDir
sh.Environment("Process")("CENTER_MONGO_URI") = "mongodb://127.0.0.1:27017"
sh.Environment("Process")("CENTER_MONGO_DB") = "DevToolCenter"
py = base & "\python\pythonw.exe"
If Not fso.FileExists(py) Then
  py = base & "\python\python.exe"
End If
main = base & "\center_server\main.py"
If Not fso.FileExists(py) Or Not fso.FileExists(main) Then
  WScript.Quit 1
End If
sh.Run """" & py & """ """ & main & """", 0, False
