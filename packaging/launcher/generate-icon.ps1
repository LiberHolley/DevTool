#Requires -Version 5.1
<#
.SYNOPSIS
  从 favicon 风格生成 DevTool.ico（供 DevTool.exe 与安装程序使用）
#>
$ErrorActionPreference = "Stop"

$OutIco = Join-Path $PSScriptRoot "DevTool.ico"
Add-Type -AssemblyName System.Drawing

function New-DevToolBitmap([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::FromArgb(255, 15, 17, 23))

    $radius = [Math]::Max(2, [int][Math]::Round($size * 0.22))
    $pad = [Math]::Max(1, [int][Math]::Round($size * 0.06))
    $rect = New-Object System.Drawing.Rectangle $pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $radius * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
    $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $g.FillPath([System.Drawing.Brushes]::Transparent, $path)

    $blue = [System.Drawing.Color]::FromArgb(255, 88, 166, 255)
    $brush = New-Object System.Drawing.SolidBrush $blue
    $sx = $size / 32.0

    # 简化版 favicon 中的 “D” 字形
    $body = New-Object System.Drawing.RectangleF (10 * $sx), (10 * $sx), (4 * $sx), (12 * $sx)
    $g.FillRectangle($brush, $body)
    $arcRect = New-Object System.Drawing.RectangleF (10 * $sx), (10 * $sx), (9.5 * $sx), (12 * $sx)
    $g.FillPie($brush, $arcRect.X, $arcRect.Y, $arcRect.Width, $arcRect.Height, 270, 180)

    $g.Dispose()
    return $bmp
}

$size = 256
$bitmap = New-DevToolBitmap $size
$hIcon = $bitmap.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($hIcon)
$stream = [System.IO.File]::Open($OutIco, [System.IO.FileMode]::Create)
try {
    $icon.Save($stream)
} finally {
    $stream.Close()
    $icon.Dispose()
    $bitmap.Dispose()
}

Write-Host "Icon generated: $OutIco" -ForegroundColor Green
