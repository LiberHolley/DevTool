#Requires -Version 5.1
<#
.SYNOPSIS
  编译 DevTool.exe 启动器（使用 Windows 自带的 csc.exe，无需安装 Python 打包工具）
#>
param(
    [Parameter(Mandatory = $true)][string]$OutDir,
    [string]$ExeName = "DevTool.exe"
)

$ErrorActionPreference = "Stop"

$PackagingDir = $PSScriptRoot
$CsPath = Join-Path $PackagingDir "launcher\DevToolLauncher.cs"
$OutExe = Join-Path $OutDir $ExeName

if (-not (Test-Path $CsPath)) {
    throw "Launcher source not found: $CsPath"
}

if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$CscCandidates = @(
    "${env:WINDIR}\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "${env:WINDIR}\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)

$Csc = $CscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Csc) {
    throw "未找到 csc.exe。请确认已安装 .NET Framework 4.x（Windows 通常自带）。"
}

$IconPath = Join-Path $PackagingDir "launcher\DevTool.ico"
if (-not (Test-Path $IconPath)) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PackagingDir "launcher\generate-icon.ps1")
}

$CscArgs = @(
    "/nologo",
    "/target:winexe",
    "/platform:anycpu",
    "/optimize+",
    "/reference:System.Windows.Forms.dll",
    "/reference:System.Drawing.dll",
    "/out:$OutExe"
)
if (Test-Path $IconPath) {
    $CscArgs += "/win32icon:$IconPath"
}

& $Csc @CscArgs $CsPath

if ($LASTEXITCODE -ne 0) {
    throw "DevTool.exe 编译失败 (exit $LASTEXITCODE)"
}

if (-not (Test-Path $OutExe)) {
    throw "DevTool.exe 未生成: $OutExe"
}

Write-Host "Launcher built: $OutExe" -ForegroundColor Green
