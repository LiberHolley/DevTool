Dim fso, sh, base, py, main, dataDir, logDir
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
dataDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\DevToolCenterServer\data"
logDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\DevToolCenterServer\log"
sh.Environment("Process")("CENTER_DATA_DIR") = dataDir
sh.Environment("Process")("CENTER_LOG_DIR") = logDir
py = base & "\python\pythonw.exe"
If Not fso.FileExists(py) Then
  py = base & "\python\python.exe"
End If
main = base & "\center_server\main.py"
If Not fso.FileExists(py) Or Not fso.FileExists(main) Then
  WScript.Quit 1
End If
sh.Run """" & py & """ """ & main & """", 0, False
