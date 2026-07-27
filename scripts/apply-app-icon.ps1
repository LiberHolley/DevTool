# Copy DevTool app icon from Downloads into frontend + packaging.
$ErrorActionPreference = "Stop"
$Src = "E:\System\Downloads\ChatGPT Image 2026年7月27日 13_09_02.png"
if (-not (Test-Path -LiteralPath $Src)) {
  throw "Source not found: $Src"
}
$Root = "D:\Work\Velis\dev-tool"
$dests = @(
  "$Root\frontend\favicon.png",
  "$Root\frontend\assets\app-icon.png",
  "$Root\packaging\launcher\app-icon.png"
)
New-Item -ItemType Directory -Force -Path "$Root\frontend\assets" | Out-Null
New-Item -ItemType Directory -Force -Path "$Root\packaging\launcher" | Out-Null
foreach ($d in $dests) {
  Copy-Item -LiteralPath $Src -Destination $d -Force
  Write-Host "OK $($d) ($((Get-Item -LiteralPath $d).Length) bytes)"
}
& "$Root\packaging\launcher\generate-icon.ps1"
Write-Host "DONE"
