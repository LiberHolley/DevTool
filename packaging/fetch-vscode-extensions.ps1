# Optional: download extra VS Code theme extensions for OpenVSCode Server.
# DevTool Sync Theme is bundled under resources/vscode-bundled-extensions/ and installed automatically.
#
# Example:
#   powershell -ExecutionPolicy Bypass -File packaging\fetch-vscode-extensions.ps1 -Root D:\Work\DevTool
param(
    [string]$Root = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

$extensions = @(
    @{
        Id = "GitHub.github-vscode-theme"
        Publisher = "GitHub"
        Name = "github-vscode-theme"
        Version = "6.5.0"
    }
)

$destRoot = Join-Path $Root "resources\vscode-optional-extensions"
New-Item -ItemType Directory -Path $destRoot -Force | Out-Null

foreach ($ext in $extensions) {
    $folder = "$($ext.Publisher).$($ext.Name)-$($ext.Version)"
    $target = Join-Path $destRoot $folder
    if (Test-Path (Join-Path $target "package.json")) {
        Write-Host "Skip existing $($ext.Id)"
        continue
    }

    $url = "https://marketplace.visualstudio.com/_apis/public/gallery/publishers/$($ext.Publisher)/vsextensions/$($ext.Name)/$($ext.Version)/vspackage"
    $vsix = Join-Path $env:TEMP "$folder.vsix"
    Write-Host "Downloading $($ext.Id) ..."
    Invoke-WebRequest -Uri $url -OutFile $vsix -UseBasicParsing

    $extract = Join-Path $env:TEMP "$folder-extract"
    if (Test-Path $extract) { Remove-Item -Recurse -Force $extract }
    New-Item -ItemType Directory -Path $extract | Out-Null
    tar -xf $vsix -C $extract

    if (Test-Path $target) { Remove-Item -Recurse -Force $target }
    Move-Item -Path $extract -Destination $target
    Remove-Item $vsix -Force -ErrorAction SilentlyContinue
    Write-Host "Installed to $target"
}

Write-Host ""
Write-Host "Optional themes saved under resources/vscode-optional-extensions/"
Write-Host "Copy desired folders into data/openvscode-server/extensions/ and restart VS Code service."
