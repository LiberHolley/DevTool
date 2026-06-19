@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0."

set "PORT=55666"
set "PY=python\python.exe"
set "PYW=python\pythonw.exe"
set "MAIN=center_server\main.py"
set "CONSOLE=0"
set "EXTRA_ARGS="

:ParseArgs
if "%~1"=="" goto ArgsDone
if /I "%~1"=="--console" (
  set "CONSOLE=1"
  shift
  goto ParseArgs
)
set "EXTRA_ARGS=!EXTRA_ARGS! %~1"
shift
goto ParseArgs

:ArgsDone
if not defined CENTER_BACKUP_DIR (
  set "CENTER_BACKUP_DIR=%LOCALAPPDATA%\DevToolCenter\backups"
)
if not defined CENTER_LOG_DIR (
  set "CENTER_LOG_DIR=%LOCALAPPDATA%\DevToolCenter\log"
)
if not defined CENTER_MONGO_URI (
  set "CENTER_MONGO_URI=mongodb://127.0.0.1:27017"
)
if not defined CENTER_MONGO_DB (
  set "CENTER_MONGO_DB=DevToolCenter"
)

if not exist "%PY%" (
  echo [Center] Embedded Python not found: %CD%\%PY%
  echo Reinstall or run from the portable folder.
  if "%CONSOLE%"=="1" pause
  exit /b 1
)

if not exist "%MAIN%" (
  echo [Center] Missing %MAIN% in %CD%
  if "%CONSOLE%"=="1" pause
  exit /b 1
)

if "%CONSOLE%"=="0" (
  if exist "%PYW%" (
    start "" /B "%PYW%" "%MAIN%" !EXTRA_ARGS!
  ) else (
    start "" /B "%PY%" "%MAIN%" !EXTRA_ARGS!
  )
  exit /b 0
)

call :ShowPortStatus
if errorlevel 2 (
  echo.
  echo [Center] Port %PORT% is in use by another program ^(not DevTool Center^).
  echo [Center] Close that program or change center_server\config.py PORT, then retry.
  pause
  exit /b 2
)

echo [Center] DevTool Center Server ^(console mode^)
echo [Center] Admin UI: http://127.0.0.1:%PORT%/admin/
echo [Center] Default login: admin / 123456
echo [Center] MongoDB: %CENTER_MONGO_URI% / %CENTER_MONGO_DB%
echo [Center] Backup dir: %CENTER_BACKUP_DIR%
echo [Center] Log dir: %CENTER_LOG_DIR%
echo.

start /B "" powershell -NoProfile -WindowStyle Hidden -Command ^
  "$p=%PORT%; for ($i=0; $i -lt 60; $i++) { if ((Test-NetConnection -ComputerName 127.0.0.1 -Port $p -WarningAction SilentlyContinue).TcpTestSucceeded) { Start-Process ('http://127.0.0.1:' + $p + '/admin/'); exit 0 }; Start-Sleep -Seconds 1 }"

"%PY%" "%MAIN%" --console !EXTRA_ARGS!
set "ERR=%ERRORLEVEL%"

echo.
if not "%ERR%"=="0" (
  echo [Center] Server stopped with error code %ERR%.
) else (
  echo [Center] Server stopped.
)
echo [Center] Log dir: %CENTER_LOG_DIR%
pause
exit /b %ERR%

:ShowPortStatus
set "PORT_BLOCK_PID="
set "PORT_BLOCK_CMD="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr /I "LISTENING"') do (
  if not defined PORT_BLOCK_PID set "PORT_BLOCK_PID=%%a"
)
if not defined PORT_BLOCK_PID exit /b 0
for /f "usebackq delims=" %%c in (`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId = !PORT_BLOCK_PID!').CommandLine" 2^>nul`) do set "PORT_BLOCK_CMD=%%c"
echo [Center] Port %PORT% is already listening ^(PID !PORT_BLOCK_PID!^).
if defined PORT_BLOCK_CMD echo [Center] Process: !PORT_BLOCK_CMD!
echo !PORT_BLOCK_CMD! | findstr /I "center_server\\main.py center_server/main.py" >nul 2>&1
if errorlevel 1 exit /b 2
echo [Center] Existing Center Server will be replaced on startup.
exit /b 0
