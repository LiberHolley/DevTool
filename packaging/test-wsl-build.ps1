$ErrorActionPreference = "Stop"
. "$PSScriptRoot\wsl-center-build.ps1"
$d = Ensure-WslLinuxBuildEnvironment
Write-Host "Distro=$d"
Invoke-WslCenterLinuxBuild -RootDir (Split-Path $PSScriptRoot -Parent) -Distro $d -PlatformId "linux-x64" -Version "0.1.0-wsltest" -OutputName "CenterServer-0.1.0-wsltest-linux-x64" -SkipPipCache
Write-Host "OK"
