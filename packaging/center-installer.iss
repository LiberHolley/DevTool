; DevTool Center Server Inno Setup template
; Run packaging\build-center-portable.ps1 first, or use package-center.bat

#define MyAppName "DevTool Center Server"
#define MyAppVersion "0.0.1"
#define MyAppPublisher "DevTool"
#define SourceDir "..\dist\CenterServer-0.0.1-win64"
#define MyAppExeName "start-center-server.bat"
#define MyAppHiddenLauncher "start-center-server-hidden.vbs"

[Setup]
AppId={{B2C3D4E5-F6A7-8901-BCDE-F12345678901}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputBaseFilename=CenterServer-{#MyAppVersion}-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
OutputDir=..\dist
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "chinesesimplified"; MessagesFile: "languages\ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加选项:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "center_server\data,center_server\data\*,center_server\backups,center_server\backups\*,center_server\log,center_server\log\*"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{sys}\wscript.exe"; Parameters: "//B //Nologo ""{app}\{#MyAppHiddenLauncher}"""; WorkingDir: "{app}"; Comment: "DevTool Center Server（后台运行）"
Name: "{group}\{#MyAppName} (控制台)"; Filename: "{sys}\cmd.exe"; Parameters: "/k call ""{app}\{#MyAppExeName}"" --console"; WorkingDir: "{app}"; Comment: "DevTool Center Server（显示控制台）"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{sys}\wscript.exe"; Parameters: "//B //Nologo ""{app}\{#MyAppHiddenLauncher}"""; WorkingDir: "{app}"; Tasks: desktopicon; Comment: "DevTool Center Server（后台运行）"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: "//B //Nologo ""{app}\{#MyAppHiddenLauncher}"""; WorkingDir: "{app}"; Description: "启动 {#MyAppName}"; Flags: nowait postinstall skipifsilent runhidden

[Code]
function InitializeSetup(): Boolean;
begin
  if not DirExists(ExpandConstant('{#SourceDir}')) then
  begin
    MsgBox('未找到打包目录: ' + ExpandConstant('{#SourceDir}') + #13#10 +
           '请先运行 packaging\build-center-portable.ps1 或 package-center.bat', mbError, MB_OK);
    Result := False;
  end
  else
    Result := True;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and not WizardSilent() then
  begin
    MsgBox('安装完成。' + #13#10 + #13#10 +
           '请从开始菜单启动 DevTool Center Server（默认后台运行，无窗口）。' + #13#10 +
           '需要查看输出时，请使用「DevTool Center Server (控制台)」。' + #13#10 +
           '管理后台: http://127.0.0.1:55666/admin/' + #13#10 +
           '默认账号: admin / 123456' + #13#10 + #13#10 +
           '数据目录: ' + ExpandConstant('{localappdata}') + '\DevToolCenter\data' + #13#10 +
           '备份目录: ' + ExpandConstant('{localappdata}') + '\DevToolCenter\backups' + #13#10 +
           '日志目录: ' + ExpandConstant('{localappdata}') + '\DevToolCenter\log' + #13#10 + #13#10 +
           '同时只能运行一个中心服务器实例。', mbInformation, MB_OK);
  end;
end;
