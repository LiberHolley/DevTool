@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo [Center] Packaging - enter version when prompted
echo.

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0packaging\package-center.ps1" %*

if errorlevel 1 (
  echo.
  echo [Center] Packaging failed.
  pause
  exit /b 1
)

echo.
pause
endlocal
