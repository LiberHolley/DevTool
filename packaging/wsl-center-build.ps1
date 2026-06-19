#Requires -Version 5.1
# WSL helpers for center-server Linux builds on Windows.

function Get-WslDistroName {
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
        return $null
    }
    try {
        $raw = (& wsl.exe -l -q 2>&1 | Out-String)
    } catch {
        return $null
    }
    if (-not $raw) { return $null }

    $names = @(
        $raw -replace "`0", "" -split "`r?`n" |
            ForEach-Object { $_.Trim() } |
            Where-Object { $_ -ne "" }
    )
    if ($names.Count -eq 0) { return $null }

    $ubuntu = $names | Where-Object { $_ -match '^Ubuntu' } | Select-Object -First 1
    if ($ubuntu) { return $ubuntu }

    return $names[0]
}

function Test-WslReady {
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
        return $false
    }
    & wsl.exe -e true 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Install-WslUbuntu {
    Write-Host ""
    Write-Host "WSL / Ubuntu not ready. Attempting setup..." -ForegroundColor Yellow
    Write-Host "  Admin approval or reboot may be required on first install." -ForegroundColor Yellow

    $installArgs = @("--install", "-d", "Ubuntu", "--no-launch")
    try {
        $proc = Start-Process -FilePath "wsl.exe" -ArgumentList $installArgs -Wait -PassThru -Verb RunAs -ErrorAction Stop
        if ($proc.ExitCode -ne 0) {
            Write-Host "wsl --install exited with code $($proc.ExitCode)" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "Could not elevate for wsl --install: $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "Run manually in an admin PowerShell:" -ForegroundColor Yellow
        Write-Host "  wsl --install -d Ubuntu" -ForegroundColor Cyan
        return $false
    }

    Start-Sleep -Seconds 3
    return (Test-WslReady)
}

function Convert-WindowsPathToWsl {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,
        [Parameter(Mandatory = $true)]
        [string]$Distro
    )

    $full = [System.IO.Path]::GetFullPath($Path)

    # Drive paths: convert locally. Avoids PowerShell stripping backslashes before wslpath.
    if ($full -match '^([A-Za-z]):\\(.*)$') {
        $drive = $Matches[1].ToLower()
        $rest = ($Matches[2] -replace '\\', '/').TrimEnd('/')
        if ($rest) {
            return "/mnt/$drive/$rest"
        }
        return "/mnt/$drive"
    }

    $wslArgs = @("-d", $Distro, "--", "wslpath", "-a", $full)
    $raw = & wsl.exe @wslArgs 2>&1
    $exitCode = $LASTEXITCODE
    $out = (($raw | ForEach-Object { "$_" }) -join [Environment]::NewLine).Trim() -replace "`0", "" -replace "`r", ""
    if (-not $out -or $exitCode -ne 0) {
        $detail = if ($out) { "$([Environment]::NewLine)$out" } else { "" }
        throw "wslpath failed for: $full$detail"
    }
    return ($out -replace "\\", "/").Trim()
}

function Normalize-ShellScriptsForWsl {
    param([Parameter(Mandatory = $true)][string]$RootDir)

    $files = @(
        (Join-Path $RootDir "package-center.sh"),
        (Join-Path $RootDir "packaging\wsl-build-center-linux.sh"),
        (Join-Path $RootDir "packaging\build-center-linux.sh"),
        (Join-Path $RootDir "packaging\start-center-server.sh")
    )
    foreach ($f in $files) {
        if (-not (Test-Path $f)) { continue }
        $text = [IO.File]::ReadAllText($f)
        if ($text -notmatch "`r") { continue }
        $text = $text -replace "`r`n", "`n" -replace "`r", "`n"
        [IO.File]::WriteAllText($f, $text, [Text.UTF8Encoding]::new($false))
    }
}

function Ensure-WslLinuxBuildEnvironment {
    param([Parameter(Mandatory = $true)][string]$RootDir)

    Normalize-ShellScriptsForWsl -RootDir $RootDir

    if (-not (Test-WslReady)) {
        if (-not (Install-WslUbuntu)) {
            throw @"
Linux build requires WSL2 + Ubuntu.
Install manually (admin PowerShell):
  wsl --install -d Ubuntu
Then reboot if prompted, open Ubuntu once to create a user, and re-run package-center.bat.
"@
        }
    }

    $distro = Get-WslDistroName
    if (-not $distro) {
        if (-not (Install-WslUbuntu)) {
            throw "No WSL distro found. Install Ubuntu: wsl --install -d Ubuntu"
        }
        $distro = Get-WslDistroName
    }
    if (-not $distro) {
        throw "No WSL distro available after install attempt."
    }

    & wsl.exe -d $distro -- echo WSL ready 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host ""
        Write-Host "Open Ubuntu from Start menu once to finish user setup, then re-run packaging." -ForegroundColor Yellow
        throw "WSL distro '$distro' is not initialized."
    }

    return $distro
}

function Invoke-WslProcessStream {
    param(
        [string[]]$Arguments,
        [string]$LogPath
    )

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "wsl.exe"
    $psi.Arguments = ($Arguments -join " ")
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    $psi.CreateNoWindow = $true

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    $lines = New-Object System.Collections.Generic.List[string]
    $outDone = $false
    $errDone = $false

    $outHandler = {
        if ($EventArgs.Data) {
            $Event.MessageData.List.Add($EventArgs.Data)
            Write-Host $EventArgs.Data
        } else {
            $Event.MessageData.Done = $true
        }
    }
    $errHandler = {
        if ($EventArgs.Data) {
            $Event.MessageData.List.Add($EventArgs.Data)
            Write-Host $EventArgs.Data
        } else {
            $Event.MessageData.Done = $true
        }
    }

    $outState = @{ List = $lines; Done = $false }
    $errState = @{ List = $lines; Done = $false }

    [void]$proc.Start()
    $outReg = Register-ObjectEvent -InputObject $proc -EventName OutputDataReceived -Action $outHandler -MessageData $outState
    $errReg = Register-ObjectEvent -InputObject $proc -EventName ErrorDataReceived -Action $errHandler -MessageData $errState
    $proc.BeginOutputReadLine()
    $proc.BeginErrorReadLine()
    $proc.WaitForExit()

    Start-Sleep -Milliseconds 200
    Unregister-Event -SourceIdentifier $outReg.Name -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier $errReg.Name -ErrorAction SilentlyContinue

    try {
        $logDir = Split-Path -Parent $LogPath
        if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
        ($lines -join [Environment]::NewLine) | Set-Content -Path $LogPath -Encoding UTF8
    } catch { }

    return $proc.ExitCode
}

function Invoke-WslCenterLinuxBuild {
    param(
        [string]$RootDir,
        [string]$Distro,
        [string]$PlatformId,
        [string]$Version,
        [string]$OutputName,
        [switch]$SkipPipCache
    )

    $wslRoot = Convert-WindowsPathToWsl -Path $RootDir -Distro $Distro
    $wrapper = "$wslRoot/packaging/wsl-build-center-linux.sh"

    $wslArgs = @(
        "-d", $Distro,
        "--",
        "bash", $wrapper,
        "-Platform", $PlatformId,
        "-Version", $Version,
        "-OutputName", $OutputName
    )
    if ($SkipPipCache) {
        $wslArgs += "-SkipPipCache"
    }

    Write-Host "WSL root: $wslRoot" -ForegroundColor DarkGray
    Write-Host "WSL command: wsl $($wslArgs -join ' ')" -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "[$PlatformId] Building (first run may take 5-10 min for Python download)..." -ForegroundColor Cyan
    Write-Host ""

    $logPath = Join-Path $RootDir "dist\linux-build-$PlatformId.log"
    $exitCode = Invoke-WslProcessStream -Arguments $wslArgs -LogPath $logPath

    if ($exitCode -ne 0) {
        $tail = ""
        if (Test-Path $logPath) {
            $tail = (Get-Content $logPath -Tail 15 -ErrorAction SilentlyContinue) -join [Environment]::NewLine
        }
        $msg = "Linux build failed for $PlatformId (WSL exit $exitCode)."
        if ($tail) { $msg += [Environment]::NewLine + $tail }
        $msg += [Environment]::NewLine + "Full log: $logPath"
        throw $msg
    }
}
