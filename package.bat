@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo [DevTool] Packaging - enter version when prompted
echo.

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0packaging\package.ps1" %*

if errorlevel 1 (
  echo.
  echo [DevTool] Packaging failed.
  pause
  exit /b 1
)

echo.
pause
endlocal
