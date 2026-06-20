#Requires -Version 5.1
<#
.SYNOPSIS
  构建 DevTool Windows 便携版（A1：嵌入式 Python，无需用户安装 Python）

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\build-portable.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\build-portable.ps1 -PythonVersion 3.11.9 -OutputName DevTool-0.0.1-win64
#>
param(
    [string]$PythonVersion = "3.11.9",
    [string]$OutputName = "",
    [string]$Version = "",
    [switch]$SkipPipCache
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$PackagingDir = Join-Path $RootDir "packaging"
$CacheDir = Join-Path $PackagingDir ".cache"
$DistRoot = Join-Path $RootDir "dist"

if (-not $OutputName) {
    $AppConfig = Get-Content (Join-Path $RootDir "app_config.json") -Raw | ConvertFrom-Json
    $Ver = if ($Version) { $Version } elseif ($AppConfig.version) { $AppConfig.version } else { "0.0.0" }
    $OutputName = "DevTool-$Ver-win64"
}

$OutDir = Join-Path $DistRoot $OutputName
$EmbedZip = Join-Path $CacheDir "python-$PythonVersion-embed-amd64.zip"
$EmbedUrl = "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-amd64.zip"
$PythonDir = Join-Path $OutDir "python"
$PythonExe = Join-Path $PythonDir "python.exe"

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

Write-Step "清理输出目录: $OutDir"
if (Test-Path $OutDir) {
    Remove-Item $OutDir -Recurse -Force
}
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null

Write-Step "下载 Python 嵌入式包 $PythonVersion"
if (-not (Test-Path $EmbedZip)) {
    Invoke-WebRequest -Uri $EmbedUrl -OutFile $EmbedZip -UseBasicParsing
}

Write-Step "解压嵌入式 Python 到 $PythonDir"
Expand-Archive -Path $EmbedZip -DestinationPath $PythonDir -Force

Write-Step "配置 python*._pth（启用 site-packages）"
$PthFile = Get-ChildItem -Path $PythonDir -Filter "python*._pth" | Select-Object -First 1
if (-not $PthFile) {
    throw "未找到 python*._pth，请检查嵌入式包版本"
}
$PthLines = Get-Content $PthFile.FullName
$PthLines = $PthLines | ForEach-Object {
    if ($_ -match '^\s*#\s*import site\s*$') { 'import site' } else { $_ }
}
if ($PthLines -notcontains 'Lib\site-packages') {
    $PthLines += 'Lib\site-packages'
}
if ($PthLines -notcontains '..\backend') {
    $PthLines += '..\backend'
}
Set-Content -Path $PthFile.FullName -Value $PthLines -Encoding ASCII

Write-Step "安装 pip"
$GetPip = Join-Path $CacheDir "get-pip.py"
if (-not (Test-Path $GetPip)) {
    Invoke-WebRequest -Uri "https://bootstrap.pypa.io/get-pip.py" -OutFile $GetPip -UseBasicParsing
}
& $PythonExe $GetPip --no-warn-script-location

Write-Step "安装 Python 依赖 (requirements.txt)"
$ReqFile = Join-Path $RootDir "requirements.txt"
$PipArgs = @("-m", "pip", "install", "-r", $ReqFile, "--no-warn-script-location")
if ($SkipPipCache) {
    $PipArgs += "--no-cache-dir"
}
& $PythonExe @PipArgs

Write-Step "复制应用文件"
$CopyItems = @(
    @{ Name = "backend"; Type = "dir" },
    @{ Name = "frontend"; Type = "dir" },
    @{ Name = "docs"; Type = "dir" },
    @{ Name = "app_config.json"; Type = "file" },
    @{ Name = "requirements.txt"; Type = "file" },
    @{ Name = "README.md"; Type = "file" },
    @{ Name = "CHANGELOG.md"; Type = "file" }
)
foreach ($Item in $CopyItems) {
    $Src = Join-Path $RootDir $Item.Name
    $Dst = Join-Path $OutDir $Item.Name
    if (-not (Test-Path $Src)) { continue }
    if ($Item.Type -eq "dir") {
        robocopy $Src $Dst /E /XD __pycache__ .pytest_cache /XF *.pyc /NFL /NDL /NJH /NJS /NC /NS | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "robocopy 失败: $($Item.Name)" }
    } else {
        Copy-Item $Src $Dst -Force
    }
}

Write-Step "排除用户数据（不打包 data/）"
$DataInOut = Join-Path $OutDir "data"
if (Test-Path $DataInOut) {
    Remove-Item $DataInOut -Recurse -Force
}

Write-Step "校验输出不含用户数据"
$ForbiddenNames = @(
    "vault.enc",
    "registry.json",
    "vault_import.json",
    "account.json",
    "chatgpt.json",
    "knowledge.json",
    "ui_state.json"
)
$Found = @(
    Get-ChildItem -Path $OutDir -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object {
            $ForbiddenNames -contains $_.Name -or
            $_.FullName -match '[\\/]data[\\/]users[\\/]'
        }
)
if ($Found.Count -gt 0) {
    $Paths = ($Found | ForEach-Object { $_.FullName }) -join [Environment]::NewLine
    throw "打包输出包含用户数据，构建中止:${Environment::NewLine}$Paths"
}
if (Test-Path $DataInOut) {
    throw "打包输出仍包含 data/ 目录: $DataInOut"
}

Write-Step "复制启动脚本"
Copy-Item (Join-Path $PackagingDir "start-devtool.bat") (Join-Path $OutDir "start-devtool.bat") -Force
Copy-Item (Join-Path $PackagingDir "start-devtool-lan.bat") (Join-Path $OutDir "start-devtool-lan.bat") -Force

# Batch files must use CRLF for cmd.exe
foreach ($Bat in @("start-devtool.bat", "start-devtool-lan.bat")) {
    $BatPath = Join-Path $OutDir $Bat
    $Content = [IO.File]::ReadAllText($BatPath) -replace "`r?`n", "`r`n"
    [IO.File]::WriteAllText($BatPath, $Content, [Text.UTF8Encoding]::new($false))
}

Write-Step "编译 DevTool.exe 启动器"
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PackagingDir "build-launcher.ps1") -OutDir $OutDir

if (-not (Test-Path $PythonExe)) {
    throw "Embedded python.exe missing after build: $PythonExe"
}

Write-Step "写入版本信息"
@(
    "DevTool portable build"
    "Version: $(if ($Version) { $Version } else { (Get-Content (Join-Path $RootDir 'app_config.json') -Raw | ConvertFrom-Json).version })"
    "Platform: Windows x64"
    "Python embed: $PythonVersion"
    "Built at: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
    "Output: $OutputName"
    "Data store: JSON files in %LOCALAPPDATA%\DevTool\data"
) | Set-Content (Join-Path $OutDir "BUILD_INFO.txt") -Encoding UTF8

Write-Host "构建完成: $OutDir" -ForegroundColor Green
Write-Host "测试: 双击 $OutDir\DevTool.exe（无窗口）" -ForegroundColor Green
Write-Host "调试: $OutDir\start-devtool.bat 或 DevTool.exe --console" -ForegroundColor Green
Write-Host "局域网: 运行 DevTool.exe -l，或双击 start-devtool-lan.bat" -ForegroundColor Green
Write-Host "备用: start-devtool.bat（高级用户）" -ForegroundColor DarkGray
Write-Host "下一步: 运行 packaging\package.ps1 生成 zip 与安装包" -ForegroundColor Yellow
