#Requires -Version 5.1
<#
.SYNOPSIS
  DevTool Center Server packaging: enter version only, build all supported platforms.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\package-center.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\package-center.ps1 -Version 0.1.0
#>
param(
    [string]$Version = "",
    [switch]$SkipInstaller,
    [switch]$SkipPipCache
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$PackagingDir = Join-Path $RootDir "packaging"
$CenterConfigPath = Join-Path $RootDir "center_server\config.py"
$AppConfigPath = Join-Path $RootDir "app_config.json"
$IssPath = Join-Path $PackagingDir "center-installer.iss"

. (Join-Path $PackagingDir "wsl-center-build.ps1")
. (Join-Path $PackagingDir "archive-dist.ps1")

# All supported center-server platforms
$CenterPlatforms = @("win64", "linux-x64")
$script:WslDistro = $null

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Read-VersionInput {
    if ($Version) { return $Version.Trim() }
    Write-Host ""
    Write-Host "DevTool Center Server packaging" -ForegroundColor Cyan
    Write-Host "Platforms: $($CenterPlatforms -join ', ')"
    $current = "0.0.0"
    if (Test-Path $CenterConfigPath) {
        $raw = Get-Content $CenterConfigPath -Raw -Encoding UTF8
        if ($raw -match 'VERSION\s*=\s*"([^"]+)"') { $current = $Matches[1] }
    } elseif (Test-Path $AppConfigPath) {
        $cfg = Get-Content $AppConfigPath -Raw | ConvertFrom-Json
        if ($cfg.version) { $current = [string]$cfg.version }
    }
    $input = (Read-Host "Enter version [$current]").Trim()
    if (-not $input) { return $current }
    if ($input -notmatch '^\d+\.\d+\.\d+(-[\w.]+)?$') {
        throw "Invalid version format, use semver e.g. 0.1.0"
    }
    return $input
}

function Set-CenterConfigVersion([string]$Ver) {
    if (-not (Test-Path $CenterConfigPath)) { throw "center_server/config.py not found" }
    $raw = Get-Content $CenterConfigPath -Raw -Encoding UTF8
    if ($raw -notmatch 'VERSION\s*=') {
        throw "center_server/config.py missing VERSION"
    }
    $updated = $raw -replace 'VERSION\s*=\s*"[^"]*"', "VERSION = `"$Ver`""
    [IO.File]::WriteAllText($CenterConfigPath, $updated, [Text.UTF8Encoding]::new($false))
}

function Set-InnoSetupVersion([string]$Ver, [string]$OutputName) {
    if (-not (Test-Path $IssPath)) { return }
    $raw = Get-Content $IssPath -Raw -Encoding UTF8
    $raw = $raw -replace '#define MyAppVersion "[^"]*"', "#define MyAppVersion `"$Ver`""
    $raw = $raw -replace '#define SourceDir "[^"]*"', "#define SourceDir `"..\dist\$OutputName`""
    [IO.File]::WriteAllText($IssPath, $raw, [Text.UTF8Encoding]::new($false))
}

function Find-InnoSetupCompiler {
    @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
}

function Get-OrEnsureWslDistro {
    if ($script:WslDistro) { return $script:WslDistro }
    Write-Step "Prepare WSL for Linux builds (auto-detect / install)"
    $script:WslDistro = Ensure-WslLinuxBuildEnvironment -RootDir $RootDir
    Write-Host "Using WSL distro: $($script:WslDistro)" -ForegroundColor Green
    return $script:WslDistro
}

function Test-CanBuildCenterPlatform([string]$PlatformId) {
    switch ($PlatformId) {
        "win64" { return $true }
        "linux-x64" {
            if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
                Write-Host "Skip linux-x64: wsl.exe not found" -ForegroundColor Yellow
                return $false
            }
            return $true
        }
        default { return $false }
    }
}

function Add-BuiltItem {
    param(
        [System.Collections.Generic.List[object]]$List,
        [object]$Item
    )
    if ($Item -is [System.Array]) {
        $Item = $Item | Where-Object { $_ -is [hashtable] } | Select-Object -Last 1
    }
    if ($null -eq $Item -or $Item -isnot [hashtable]) {
        throw "Build returned unexpected result (expected hashtable)."
    }
    [void]$List.Add($Item)
}

function Write-CenterPackagingSummary {
    param(
        [System.Collections.Generic.List[object]]$Items,
        [string[]]$Skipped
    )

    Write-Host ""
    Write-Host "Center Server packaging complete" -ForegroundColor Green
    Write-Host ("-" * 44) -ForegroundColor DarkGray

    foreach ($item in $Items) {
        if (-not ($item -is [hashtable]) -or -not $item.Platform) { continue }
        Write-Host ""
        Write-Host "  [$($item.Platform)]" -ForegroundColor Cyan
        if ($item.ZipPath) {
            $kind = if ($item.PackageKind) { $item.PackageKind } else { "portable" }
            Write-Host "    portable : $($item.ZipPath) ($kind)"
        } elseif ($item.OutDir) {
            $kind = if ($item.PackageKind) { $item.PackageKind } else { "portable" }
            Write-Host "    output   : $($item.OutDir) ($kind)"
        }
        if ($item.SetupExe) {
            Write-Host "    installer: $($item.SetupExe)"
        }
        if ($item.Archive) {
            Write-Host "    archive  : $($item.Archive)"
        }
    }

    if ($Skipped -and $Skipped.Count -gt 0) {
        Write-Host ""
        Write-Host "  Skipped or failed: $($Skipped -join ', ')" -ForegroundColor Yellow
    }
    Write-Host ""
}

function Build-CenterWin64 {
    param([string]$Ver)

    $outputName = "CenterServer-$Ver-win64"
    $outDir = Join-Path $RootDir "dist\$outputName"

    Write-Step "[win64] Windows x64 -> dist\$outputName"
    Set-InnoSetupVersion $Ver $outputName

    $buildArgs = @(
        "-ExecutionPolicy", "Bypass",
        "-File", (Join-Path $PackagingDir "build-center-portable.ps1"),
        "-OutputName", $outputName,
        "-Version", $Ver
    )
    if ($SkipPipCache) { $buildArgs += "-SkipPipCache" }
    & powershell @buildArgs | Out-Null

    if (-not (Test-Path $outDir)) {
        throw "Build failed: $outDir"
    }

    $setupExe = $null
    if (-not $SkipInstaller) {
        $setupPath = Join-Path $RootDir "dist\CenterServer-$Ver-setup.exe"
        $iscc = Find-InnoSetupCompiler
        if ($iscc) {
            Write-Step "[win64] Compile installer (Inno Setup)"
            & $iscc $IssPath | Out-Null
            if ($LASTEXITCODE -ne 0) {
                throw "Inno Setup failed (exit $LASTEXITCODE)"
            }
            if (Test-Path $setupPath) { $setupExe = $setupPath }
        } else {
            Write-Host "Inno Setup not found, skipping .exe installer" -ForegroundColor Yellow
        }
    }

    Write-Step "[win64] Create portable zip"
    $zipPath = New-DistZipArchive -FolderPath $outDir -RemoveSource

    return @{
        Platform    = "win64"
        PackageKind = "portable"
        OutDir      = $null
        ZipPath     = $zipPath
        Archive     = $null
        SetupExe    = $setupExe
    }
}

function Build-CenterLinux {
    param(
        [string]$Ver,
        [string]$PlatformId
    )

    $distro = Get-OrEnsureWslDistro
    $outputName = "CenterServer-$Ver-$PlatformId"

    Write-Step "[$PlatformId] Linux portable -> dist\$outputName (via WSL $distro)"

    Invoke-WslCenterLinuxBuild `
        -RootDir $RootDir `
        -Distro $distro `
        -PlatformId $PlatformId `
        -Version $Ver `
        -OutputName $outputName `
        -SkipPipCache:$SkipPipCache

    $outDir = Join-Path $RootDir "dist\$outputName"
    $archive = Join-Path $RootDir "dist\$outputName.tar.gz"
    if (-not (Test-Path $archive)) {
        throw "Build failed: archive missing $archive"
    }
    if (Test-Path $outDir) {
        Remove-Item -LiteralPath $outDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    return @{
        Platform    = $PlatformId
        PackageKind = "portable"
        OutDir      = $null
        ZipPath     = $null
        Archive     = $archive
        SetupExe    = $null
    }
}

function Build-CenterPlatform {
    param(
        [string]$Ver,
        [string]$PlatformId
    )

    if (-not (Test-CanBuildCenterPlatform $PlatformId)) {
        return $null
    }

    switch ($PlatformId) {
        "win64" { return Build-CenterWin64 -Ver $Ver }
        default { return Build-CenterLinux -Ver $Ver -PlatformId $PlatformId }
    }
}

$ver = Read-VersionInput
Set-CenterConfigVersion $ver

Write-Step "Version $ver | building up to $($CenterPlatforms.Count) platform(s)"
$built = [System.Collections.Generic.List[object]]::new()
$skipped = @()

foreach ($platId in $CenterPlatforms) {
    try {
        $item = Build-CenterPlatform -Ver $ver -PlatformId $platId
        if ($item) {
            Add-BuiltItem -List $built -Item $item
        } else {
            $skipped += $platId
        }
    } catch {
        if ($platId -like "linux-*") {
            Write-Host ""
            Write-Host "[$platId] FAILED" -ForegroundColor Red
            $errText = if ($_.Exception.Message) { $_.Exception.Message } else { "$_" }
            Write-Host $errText -ForegroundColor Red
            $skipped += $platId
        } else {
            throw
        }
    }
}

Write-CenterPackagingSummary -Items $built -Skipped $skipped
if ($built.Count -eq 0) {
    throw "No platforms were built successfully."
}
