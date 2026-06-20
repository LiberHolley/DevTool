#Requires -Version 5.1
<#
.SYNOPSIS
  Build DevTool Center Server Windows portable package (embedded Python).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\build-center-portable.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\build-center-portable.ps1 -OutputName CenterServer-0.1.0-win64 -Version 0.1.0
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
$CenterConfigPath = Join-Path $RootDir "center_server\config.py"

function Get-DefaultVersion {
    if ($Version) { return $Version }
    if (Test-Path $CenterConfigPath) {
        $raw = Get-Content $CenterConfigPath -Raw -Encoding UTF8
        if ($raw -match 'VERSION\s*=\s*"([^"]+)"') { return $Matches[1] }
    }
    $AppConfig = Join-Path $RootDir "app_config.json"
    if (Test-Path $AppConfig) {
        $cfg = Get-Content $AppConfig -Raw | ConvertFrom-Json
        if ($cfg.version) { return [string]$cfg.version }
    }
    return "0.0.0"
}

if (-not $OutputName) {
    $Ver = Get-DefaultVersion
    $OutputName = "CenterServer-$Ver-win64"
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

Write-Step "Clean output: $OutDir"
if (Test-Path $OutDir) {
    Remove-Item $OutDir -Recurse -Force
}
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null

Write-Step "Download Python embed $PythonVersion"
if (-not (Test-Path $EmbedZip)) {
    Invoke-WebRequest -Uri $EmbedUrl -OutFile $EmbedZip -UseBasicParsing
}

Write-Step "Extract Python to $PythonDir"
Expand-Archive -Path $EmbedZip -DestinationPath $PythonDir -Force

Write-Step "Configure python*._pth (enable site-packages)"
$PthFile = Get-ChildItem -Path $PythonDir -Filter "python*._pth" | Select-Object -First 1
if (-not $PthFile) {
    throw "python*._pth not found in embed package"
}
$PthLines = Get-Content $PthFile.FullName
$PthLines = $PthLines | ForEach-Object {
    if ($_ -match '^\s*#\s*import site\s*$') { 'import site' } else { $_ }
}
foreach ($Line in @('Lib\site-packages', '..\center_server', '..\backend')) {
    if ($PthLines -notcontains $Line) {
        $PthLines += $Line
    }
}
Set-Content -Path $PthFile.FullName -Value $PthLines -Encoding ASCII

Write-Step "Install pip"
$GetPip = Join-Path $CacheDir "get-pip.py"
if (-not (Test-Path $GetPip)) {
    Invoke-WebRequest -Uri "https://bootstrap.pypa.io/get-pip.py" -OutFile $GetPip -UseBasicParsing
}
& $PythonExe $GetPip --no-warn-script-location

Write-Step "Install dependencies (center-requirements.txt)"
$ReqFile = Join-Path $PackagingDir "center-requirements.txt"
$PipArgs = @("-m", "pip", "install", "-r", $ReqFile, "--no-warn-script-location")
if ($SkipPipCache) {
    $PipArgs += "--no-cache-dir"
}
& $PythonExe @PipArgs

Write-Step "Copy application files"
$CenterDst = Join-Path $OutDir "center_server"
robocopy (Join-Path $RootDir "center_server") $CenterDst /E /XD __pycache__ data log .pytest_cache /XF *.pyc /NFL /NDL /NJH /NJS /NC /NS | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed: center_server" }

$BackendDst = Join-Path $OutDir "backend"
New-Item -ItemType Directory -Path $BackendDst -Force | Out-Null
Copy-Item (Join-Path $RootDir "backend\server_util.py") (Join-Path $BackendDst "server_util.py") -Force

Write-Step "Exclude runtime data (no center_server/data/)"
$DataInOut = Join-Path $OutDir "center_server\data"
if (Test-Path $DataInOut) {
    Remove-Item $DataInOut -Recurse -Force
}
$LogInOut = Join-Path $OutDir "center_server\log"
if (Test-Path $LogInOut) {
    Remove-Item $LogInOut -Recurse -Force
}

Write-Step "Copy launcher scripts"
Copy-Item (Join-Path $PackagingDir "start-center-server.bat") (Join-Path $OutDir "start-center-server.bat") -Force
Copy-Item (Join-Path $PackagingDir "start-center-server-hidden.vbs") (Join-Path $OutDir "start-center-server-hidden.vbs") -Force
$BatPath = Join-Path $OutDir "start-center-server.bat"
$Content = [IO.File]::ReadAllText($BatPath) -replace "`r?`n", "`r`n"
[IO.File]::WriteAllText($BatPath, $Content, [Text.UTF8Encoding]::new($false))

Write-Step "Verify output has no user data"
$ForbiddenNames = @(
    "users.json",
    "admin_sessions.json",
    "smtp_settings.json",
    "feedback_usage.json"
)
$Found = @(
    Get-ChildItem -Path $OutDir -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object {
            $ForbiddenNames -contains $_.Name -or
            $_.FullName -match '[\\/]center_server[\\/]data[\\/]'
        }
)
if ($Found.Count -gt 0) {
    $Paths = ($Found | ForEach-Object { $_.FullName }) -join [Environment]::NewLine
    throw "Package output contains user data, aborting:${Environment::NewLine}$Paths"
}

if (-not (Test-Path $PythonExe)) {
    throw "Embedded python.exe missing after build: $PythonExe"
}

$BuildVersion = Get-DefaultVersion
Write-Step "Write BUILD_INFO.txt"
@(
    "DevTool Center Server portable build"
    "Version: $BuildVersion"
    "Platform: Windows x64"
    "Python embed: $PythonVersion"
    "Built at: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
    "Output: $OutputName"
    "Admin UI: http://127.0.0.1:55666/admin/"
    "Default admin: admin / 123456 (change after first login)"
    "Data store: JSON files in %LOCALAPPDATA%\\DevToolCenter\\data"
    "Backup dir: %LOCALAPPDATA%\DevToolCenter\backups"
    "Default: background (no window). Console: start-center-server.bat --console"
) | Set-Content (Join-Path $OutDir "BUILD_INFO.txt") -Encoding UTF8

Write-Host ""
Write-Host "Build complete: $OutDir" -ForegroundColor Green
Write-Host "Test (background): $OutDir\start-center-server-hidden.vbs" -ForegroundColor Green
Write-Host "Test (console):    $OutDir\start-center-server.bat --console" -ForegroundColor Green
Write-Host "Next: run packaging\package-center.ps1 to create zip / installer" -ForegroundColor Yellow
