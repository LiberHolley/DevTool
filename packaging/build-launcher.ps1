#Requires -Version 5.1
<#
.SYNOPSIS
  编译 DevTool.exe 启动器（dotnet + WebView2）

.PARAMETER OutDir
  输出目录。默认：dev-tool/build

.PARAMETER ExeName
  输出可执行文件名。默认：DevTool.exe
#>
param(
    [string]$OutDir = "",
    [string]$ExeName = "DevTool.exe"
)

$ErrorActionPreference = "Stop"

$PackagingDir = $PSScriptRoot
$RootDir = Split-Path $PackagingDir -Parent
$LauncherDir = Join-Path $PackagingDir "launcher"
$Csproj = Join-Path $LauncherDir "DevToolLauncher.csproj"

if ([string]::IsNullOrWhiteSpace($OutDir)) {
    $OutDir = Join-Path $RootDir "build"
} elseif (-not [System.IO.Path]::IsPathRooted($OutDir)) {
    $OutDir = Join-Path (Get-Location) $OutDir
}

$OutExe = Join-Path $OutDir $ExeName

if (-not (Test-Path $Csproj)) {
    throw "Launcher project not found: $Csproj"
}

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw "未找到 dotnet SDK。请安装 .NET 8 SDK 后重试。"
}

if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$IconPath = Join-Path $LauncherDir "DevTool.ico"
if (-not (Test-Path $IconPath)) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $LauncherDir "generate-icon.ps1")
}

$PublishDir = Join-Path $LauncherDir "out"
if (Test-Path $PublishDir) {
    Remove-Item $PublishDir -Recurse -Force
}

& dotnet publish $Csproj `
    -c Release `
    -r win-x64 `
    --self-contained false `
    -o $PublishDir `
    /p:DebugType=None `
    /p:DebugSymbols=false

if ($LASTEXITCODE -ne 0) {
    throw "DevTool.exe 编译失败 (exit $LASTEXITCODE)"
}

$BuiltExe = Join-Path $PublishDir "DevTool.exe"
if (-not (Test-Path $BuiltExe)) {
    throw "DevTool.exe 未生成: $BuiltExe"
}

Copy-Item $BuiltExe $OutExe -Force
Get-ChildItem $PublishDir -File | Where-Object {
    $_.Name -like "Microsoft.Web.WebView2*.dll" -or
    $_.Name -eq "WebView2Loader.dll" -or
    $_.Name -like "DevTool.dll*" -or
    $_.Name -like "DevTool.deps.json" -or
    $_.Name -like "DevTool.runtimeconfig.json"
} | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $OutDir $_.Name) -Force
}

# Also copy entire publish payload next to exe for WebView2 native loader.
Copy-Item (Join-Path $PublishDir "*") $OutDir -Recurse -Force

Write-Host "Launcher built: $OutExe" -ForegroundColor Green
Write-Host "Requires Microsoft Edge WebView2 Runtime on the machine." -ForegroundColor DarkGray
