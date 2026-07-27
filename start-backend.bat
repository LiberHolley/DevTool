@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "MAIN=backend\main.py"
set "PY=python"
set "CENTRAL_MODE=local"
set "PASSTHRU_ARGS="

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

:parse_args
if "%~1"=="" goto done_parse
if /i "%~1"=="local" (
  set "CENTRAL_MODE=local"
  shift
  goto parse_args
)
if /i "%~1"=="remote" (
  set "CENTRAL_MODE=remote"
  shift
  goto parse_args
)
if /i "%~1"=="-r" (
  set "CENTRAL_MODE=remote"
  shift
  goto parse_args
)
if /i "%~1"=="--remote" (
  set "CENTRAL_MODE=remote"
  shift
  goto parse_args
)
set "PASSTHRU_ARGS=%PASSTHRU_ARGS% %1"
shift
goto parse_args

:done_parse
if /i "%CENTRAL_MODE%"=="remote" (
  set "DEVTOOL_CENTRAL_MODE=remote"
) else (
  set "DEVTOOL_CENTRAL_MODE=local"
)

echo [DevTool] 启动后端 ^(%PY%^) ...
echo 本机访问: http://127.0.0.1:55555
if /i "%CENTRAL_MODE%"=="remote" (
  echo 中心服务器: 远程 http://118.31.67.44:55666
) else (
  echo 中心服务器: 本地 http://127.0.0.1:55666
)
echo 用法: start-backend.bat [local^|remote^|-r] [-l]
echo   local   连接本机中心服 ^(默认^)
echo   remote  连接已部署的中心服
echo   -r      同 remote
echo   -l      局域网模式
echo.

"%PY%" "%MAIN%" %PASSTHRU_ARGS%

if errorlevel 1 pause

endlocal
