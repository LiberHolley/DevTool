@echo off
setlocal
set "SRC=E:\System\Downloads\ChatGPT Image 2026年7月27日 13_09_02.png"
set "ROOT=%~dp0.."
if not exist "%SRC%" (
  echo Source not found: %SRC%
  pause
  exit /b 1
)
mkdir "%ROOT%\frontend\assets" 2>nul
mkdir "%ROOT%\packaging\launcher" 2>nul
copy /Y "%SRC%" "%ROOT%\frontend\favicon.png" >nul
copy /Y "%SRC%" "%ROOT%\frontend\assets\app-icon.png" >nul
copy /Y "%SRC%" "%ROOT%\packaging\launcher\app-icon.png" >nul
echo Copied favicon.png / app-icon.png
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\packaging\launcher\generate-icon.ps1"
echo Done.
pause
