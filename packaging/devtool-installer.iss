; DevTool Inno Setup 模板
; 使用前请先运行 packaging\build-portable.ps1 生成 dist\DevTool-x.x.x-win64
; 在 Inno Setup Compiler 中打开本文件，修改 #define SourceDir 后编译

#define MyAppName "DevTool"
#define MyAppVersion "0.0.2"
#define MyAppPublisher "DevTool"
#define SourceDir "..\dist\DevTool-0.0.2-win64"
#define MyAppExeName "DevTool.exe"
#define MyAppBatName "start-devtool.bat"
#define MyAppLanBatName "start-devtool-lan.bat"

[Setup]
AppId={{A1B2C3D4-E5F6-7890-ABCD-EF1234567890}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputBaseFilename=DevTool-{#MyAppVersion}-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
OutputDir=..\dist
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "chinesesimplified"; MessagesFile: "languages\ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加选项:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "data,data\*"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"
Name: "{group}\{#MyAppName} (局域网)"; Filename: "{app}\{#MyAppExeName}"; Parameters: "-l"; WorkingDir: "{app}"
Name: "{group}\{#MyAppName} (控制台脚本)"; Filename: "{app}\{#MyAppBatName}"; WorkingDir: "{app}"; Comment: "备用 bat 启动方式"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "启动 {#MyAppName}"; Flags: nowait postinstall skipifsilent shellexec

[Code]
function InitializeSetup(): Boolean;
begin
  if not DirExists(ExpandConstant('{#SourceDir}')) then
  begin
    MsgBox('未找到打包目录: ' + ExpandConstant('{#SourceDir}') + #13#10 +
           '请先运行 packaging\build-portable.ps1', mbError, MB_OK);
    Result := False;
  end
  else
    Result := True;
end;
