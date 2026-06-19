@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo [DevTool] 打包工具 — 按提示选择平台与版本
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File packaging\package.ps1 %*

if errorlevel 1 (
  echo.
  echo [DevTool] 打包失败。
  pause
  exit /b 1
)

echo.
pause
endlocal
