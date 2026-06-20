# Download OpenVSCode Server (Linux x64) into DevTool/vscode/
# OpenVSCode Server 官方仅发布 Linux tar.gz；Windows 上 DevTool 通过 WSL 运行。
# Example: powershell -ExecutionPolicy Bypass -File packaging\fetch-openvscode.ps1 -Root D:\Work\DevTool
param(
    [string]$Version = "1.96.4",
    [string]$Root = (Split-Path -Parent $PSScriptRoot),
    [switch]$SkipIfPresent
)

$ErrorActionPreference = "Stop"
$destDir = Join-Path $Root "vscode"
$bin = Join-Path $destDir "bin\openvscode-server"
if ($SkipIfPresent -and (Test-Path $bin)) {
    Write-Host "OpenVSCode Server already present at $bin"
    return
}

$asset = "openvscode-server-v$Version-linux-x64.tar.gz"
$url = "https://github.com/gitpod-io/openvscode-server/releases/download/openvscode-server-v$Version/$asset"
$tarPath = Join-Path $env:TEMP $asset

Write-Host "Downloading $url ..."
Invoke-WebRequest -Uri $url -OutFile $tarPath -UseBasicParsing

if (Test-Path $destDir) {
    Remove-Item -Recurse -Force $destDir
}
New-Item -ItemType Directory -Path $destDir | Out-Null

Write-Host "Extracting to $destDir ..."
tar -xzf $tarPath -C $destDir
Remove-Item $tarPath -Force

$inner = Get-ChildItem -Path $destDir -Directory | Where-Object { $_.Name -like "openvscode-server-v*" } | Select-Object -First 1
if ($inner) {
    Get-ChildItem -Path $inner.FullName | Move-Item -Destination $destDir -Force
    Remove-Item $inner.FullName -Recurse -Force
}

if (-not (Test-Path $bin)) {
    throw "Expected binary not found: $bin"
}
Write-Host "OpenVSCode Server ready at $bin"
Write-Host "Windows: DevTool will run this via WSL (requires WSL installed)."
