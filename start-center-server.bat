@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "MAIN=center_server\main.py"
set "PY=python"

if exist ".venv\Scripts\python.exe" (
  set "PY=.venv\Scripts\python.exe"
)

if not exist "%MAIN%" (
  echo [Center] 未找到 %MAIN%，请在项目根目录运行此脚本。
  pause
  exit /b 1
)

"%PY%" --version >nul 2>&1
if errorlevel 1 (
  echo [Center] 未找到 Python。请安装 Python 3.10+ 并执行 pip install -r requirements.txt
  pause
  exit /b 1
)

echo [Center] 启动中心服务器 ^(%PY%^，控制台模式^) ...
echo 服务地址: http://127.0.0.1:55666
echo 管理后台: http://127.0.0.1:55666/admin/
echo MongoDB: 见 center_server\config.py（开发环境本机无认证；打包版内置宝塔账号）
echo 备份目录: center_server\backups
echo 日志目录: center_server\log
echo.

"%PY%" "%MAIN%" --console %*

if errorlevel 1 pause

endlocal
