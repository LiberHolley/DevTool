@echo off
setlocal
call "%ProgramFiles%\VS\VC\Auxiliary\Build\vcvars64.bat" >nul 2>&1
if errorlevel 1 (
  echo Visual Studio C++ build tools not found.
  exit /b 1
)
cd /d "%~dp0..\everything-sdk\src"
cl /nologo /LD /O2 /DUNICODE /D_UNICODE Everything.c /Fe..\dll\Everything64.dll /link /DEF:Everything64.def user32.lib shell32.lib advapi32.lib
if errorlevel 1 exit /b 1
copy /Y "..\dll\Everything64.dll" "%~dp0Everything64.dll" >nul
echo Built %~dp0Everything64.dll
echo Restart DevTool backend to load the updated DLL.
