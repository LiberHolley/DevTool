#Requires -Version 5.1
<#
.SYNOPSIS
  将 dist 下的便携版目录打成 zip，并可选删除展开文件夹。
#>

function New-DistZipArchive {
    param(
        [Parameter(Mandatory = $true)][string]$FolderPath,
        [switch]$RemoveSource
    )

    if (-not (Test-Path $FolderPath)) {
        throw "Folder not found: $FolderPath"
    }

    $resolved = (Resolve-Path -LiteralPath $FolderPath).Path
    if (-not (Test-Path -LiteralPath $resolved -PathType Container)) {
        throw "Not a directory: $resolved"
    }

    $parent = Split-Path -Parent $resolved
    $name = Split-Path -Leaf $resolved
    $zipPath = Join-Path $parent "$name.zip"

    if (Test-Path -LiteralPath $zipPath) {
        Remove-Item -LiteralPath $zipPath -Force
    }

    Write-Host "Creating zip: $zipPath" -ForegroundColor Cyan
    Compress-Archive -LiteralPath $resolved -DestinationPath $zipPath -CompressionLevel Optimal -Force

    if (-not (Test-Path -LiteralPath $zipPath)) {
        throw "Zip not created: $zipPath"
    }

    if ($RemoveSource) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
        Write-Host "Removed folder: $resolved" -ForegroundColor DarkGray
    }

    return $zipPath
}

if ($MyInvocation.InvocationName -ne '.') {
    param(
        [Parameter(Mandatory = $true)][string]$FolderPath,
        [switch]$RemoveSource
    )
    New-DistZipArchive -FolderPath $FolderPath -RemoveSource:$RemoveSource
}
