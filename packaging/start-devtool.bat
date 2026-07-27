@echo off
setlocal EnableExtensions
cd /d "%~dp0."

set "PY=python\python.exe"
set "MAIN=backend\main.py"

if not exist "%PY%" (
  echo [DevTool] Embedded Python not found: %CD%\%PY%
  echo Run packaging\build-portable.ps1 first, or from repo root:
  echo   python backend\main.py
  pause
  exit /b 1
)

if not exist "%MAIN%" (
  echo [DevTool] backend\main.py not found in %CD%
  pause
  exit /b 1
)

set "DEVTOOL_PACKAGED=1"
if not defined DEVTOOL_DATA_DIR (
  if defined VELIS_STEAM_ID_64 (
    set "DEVTOOL_DATA_DIR=%APPDATA%\Velis\%VELIS_STEAM_ID_64%\DevTool"
  ) else (
    set "DEVTOOL_DATA_DIR=%APPDATA%\Velis\Development\DevTool"
  )
)
echo [DevTool] Data dir: %DEVTOOL_DATA_DIR%
echo [DevTool] 启动后请访问 http://127.0.0.1:55555

"%PY%" "%MAIN%" %*

endlocal
