@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "MAIN=backend\main.py"
set "PY=python"

if exist ".venv\Scripts\python.exe" (
  set "PY=.venv\Scripts\python.exe"
)

if not exist "%MAIN%" (
  echo [DevTool] 未找到 %MAIN%，请在项目根目录运行此脚本。
  pause
  exit /b 1
)

"%PY%" --version >nul 2>&1
if errorlevel 1 (
  echo [DevTool] 未找到 Python。请安装 Python 3.10+，或执行：
  echo   python -m venv .venv
  echo   .venv\Scripts\activate
  echo   pip install -r requirements.txt
  pause
  exit /b 1
)

echo [DevTool] 启动后端 ^(%PY%^) ...
echo 本机访问: http://127.0.0.1:55555
echo 局域网模式: start-backend.bat -l
echo.

"%PY%" "%MAIN%" %*

if errorlevel 1 pause

endlocal
