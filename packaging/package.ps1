#Requires -Version 5.1
<#
.SYNOPSIS
  DevTool 一键打包：选择平台与版本，生成便携版目录（可选 Inno Setup 安装包）

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\package.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\package.ps1 -Platform win64 -Version 0.1.0
#>
param(
    [ValidateSet("win64", "")]
    [string]$Platform = "",
    [string]$Version = "",
    [switch]$SkipInstaller,
    [switch]$SkipPipCache
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$PackagingDir = Join-Path $RootDir "packaging"
$AppConfigPath = Join-Path $RootDir "app_config.json"
$IssPath = Join-Path $PackagingDir "devtool-installer.iss"

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Read-PlatformChoice {
    if ($Platform) { return $Platform.ToLower() }
    Write-Host ""
    Write-Host "DevTool 打包工具" -ForegroundColor Cyan
    Write-Host "可用平台:"
    Write-Host "  1) win64   Windows x64（默认）"
    Write-Host ""
    $choice = (Read-Host "选择平台 [1]").Trim()
    if (-not $choice -or $choice -eq "1" -or $choice -eq "win64") { return "win64" }
    throw "不支持的平台: $choice（当前仅支持 win64）"
}

function Read-VersionInput {
    if ($Version) { return $Version.Trim() }
    $current = "0.0.0"
    if (Test-Path $AppConfigPath) {
        $cfg = Get-Content $AppConfigPath -Raw | ConvertFrom-Json
        if ($cfg.version) { $current = [string]$cfg.version }
    }
    $input = (Read-Host "输入版本号 [$current]").Trim()
    if (-not $input) { return $current }
    if ($input -notmatch '^\d+\.\d+\.\d+(-[\w.]+)?$') {
        throw "版本号格式无效，请使用 semver，例如 0.1.0"
    }
    return $input
}

function Set-AppConfigVersion([string]$Ver) {
    if (-not (Test-Path $AppConfigPath)) { throw "未找到 app_config.json" }
    $raw = Get-Content $AppConfigPath -Raw -Encoding UTF8
    if ($raw -notmatch '"version"\s*:') {
        throw "app_config.json 中缺少 version 字段"
    }
    $updated = $raw -replace '"version"\s*:\s*"[^"]*"', "`"version`": `"$Ver`""
    [IO.File]::WriteAllText($AppConfigPath, $updated, [Text.UTF8Encoding]::new($false))
}

function Set-InnoSetupVersion([string]$Ver, [string]$OutputName) {
    if (-not (Test-Path $IssPath)) { return }
    $raw = Get-Content $IssPath -Raw -Encoding UTF8
    $raw = $raw -replace '#define MyAppVersion "[^"]*"', "#define MyAppVersion `"$Ver`""
    $raw = $raw -replace '#define SourceDir "[^"]*"', "#define SourceDir `"..\dist\$OutputName`""
    [IO.File]::WriteAllText($IssPath, $raw, [Text.UTF8Encoding]::new($false))
}

function Find-InnoSetupCompiler {
    @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
}

$plat = Read-PlatformChoice
$ver = Read-VersionInput
if ($plat -ne "win64") {
    throw "当前仅支持 win64 平台"
}

$OutputName = "DevTool-$ver-win64"
$OutDir = Join-Path $RootDir "dist\$OutputName"

Write-Step "版本: $ver | 平台: Windows x64 | 输出: dist\$OutputName"
Set-AppConfigVersion $ver
Set-InnoSetupVersion $ver $OutputName

Write-Step "构建便携版（嵌入式 Python）"
$BuildArgs = @(
    "-ExecutionPolicy", "Bypass",
    "-File", (Join-Path $PackagingDir "build-portable.ps1"),
    "-OutputName", $OutputName,
    "-Version", $ver
)
if ($SkipPipCache) { $BuildArgs += "-SkipPipCache" }
& powershell @BuildArgs

if (-not (Test-Path $OutDir)) {
    throw "构建失败：未生成 $OutDir"
}

$SetupExe = Join-Path $RootDir "dist\DevTool-$ver-setup.exe"
if (-not $SkipInstaller) {
    $Iscc = Find-InnoSetupCompiler
    if ($Iscc) {
        Write-Step "编译安装包 (Inno Setup)"
        & $Iscc $IssPath
        if ($LASTEXITCODE -ne 0) {
            throw "Inno Setup 编译失败 (exit $LASTEXITCODE)"
        }
    } else {
        Write-Host ""
        Write-Host "未检测到 Inno Setup，跳过安装包。便携版已就绪: $OutDir" -ForegroundColor Yellow
        Write-Host "如需 .exe 安装程序，请安装 Inno Setup 6 后重新运行本脚本。" -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "打包完成" -ForegroundColor Green
Write-Host "  便携版目录: $OutDir"
Write-Host "  启动测试:   $OutDir\start-devtool.bat"
if (Test-Path $SetupExe) {
    Write-Host "  安装程序:   $SetupExe"
}
