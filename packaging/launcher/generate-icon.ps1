#Requires -Version 5.1
<#
.SYNOPSIS
  从 frontend/favicon.png（或 packaging/launcher/app-icon.png）生成多尺寸 DevTool.ico
#>
$ErrorActionPreference = "Stop"

$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (-not (Test-Path (Join-Path $Root "frontend"))) {
  $Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
}
$SrcPng = Join-Path $Root "frontend\favicon.png"
if (-not (Test-Path -LiteralPath $SrcPng)) {
  $SrcPng = Join-Path $PSScriptRoot "app-icon.png"
}
if (-not (Test-Path -LiteralPath $SrcPng)) {
  throw "缺少图标源: frontend/favicon.png 或 packaging/launcher/app-icon.png"
}

$OutIco = Join-Path $PSScriptRoot "DevTool.ico"

# Prefer Pillow for a real multi-size ICO (tray / taskbar / installer)
$py = Get-Command python -ErrorAction SilentlyContinue
if ($py) {
  $srcEsc = $SrcPng.Replace("\", "\\")
  $outEsc = $OutIco.Replace("\", "\\")
  $code = @"
from PIL import Image
im = Image.open(r'$SrcPng').convert('RGBA')
sizes = [(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)]
im.save(r'$OutIco', format='ICO', sizes=sizes)
print('ok')
"@
  $tmp = Join-Path $env:TEMP "devtool-gen-ico.py"
  Set-Content -LiteralPath $tmp -Value $code -Encoding UTF8
  & python $tmp
  if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $OutIco)) {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    Write-Host "Icon generated: $OutIco" -ForegroundColor Green
    exit 0
  }
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  Write-Host "Pillow ICO failed; falling back to System.Drawing" -ForegroundColor Yellow
}

Add-Type -AssemblyName System.Drawing

$bmp = [System.Drawing.Bitmap]::FromFile($SrcPng)
try {
  $size = 256
  $resized = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($resized)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($bmp, 0, 0, $size, $size)
  $g.Dispose()

  $hIcon = $resized.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($hIcon)
  $stream = [System.IO.File]::Open($OutIco, [System.IO.FileMode]::Create)
  try {
    $icon.Save($stream)
  } finally {
    $stream.Close()
    $icon.Dispose()
    $resized.Dispose()
  }
} finally {
  $bmp.Dispose()
}

Write-Host "Icon generated: $OutIco" -ForegroundColor Green
