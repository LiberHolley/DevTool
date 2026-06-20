#Requires -Version 5.1
<#
.SYNOPSIS
  DevTool client packaging: enter version only, build all supported platforms.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\package.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\package.ps1 -Version 0.1.0
#>
param(
    [string]$Version = "",
    [switch]$SkipInstaller,
    [switch]$SkipPipCache
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$PackagingDir = Join-Path $RootDir "packaging"
$AppConfigPath = Join-Path $RootDir "app_config.json"
$IssPath = Join-Path $PackagingDir "devtool-installer.iss"
. (Join-Path $PackagingDir "archive-dist.ps1")

# Supported client platforms (add entries here when new targets are ready)
$ClientPlatforms = @(
    @{ Id = "win64"; Label = "Windows x64" }
)

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Read-VersionInput {
    if ($Version) { return $Version.Trim() }
    Write-Host ""
    Write-Host "DevTool client packaging" -ForegroundColor Cyan
    Write-Host "Platforms: $(($ClientPlatforms | ForEach-Object { $_.Label }) -join ', ')"
    $current = "0.0.0"
    if (Test-Path $AppConfigPath) {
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

function Set-AppConfigVersion([string]$Ver) {
    if (-not (Test-Path $AppConfigPath)) { throw "app_config.json not found" }
    $raw = Get-Content $AppConfigPath -Raw -Encoding UTF8
    if ($raw -notmatch '"version"\s*:') {
        throw "app_config.json missing version field"
    }
    $updated = $raw -replace '"version"\s*:\s*"[^"]*"', "`"version`": `"$Ver`""
    [IO.File]::WriteAllText($AppConfigPath, $updated, [Text.UTF8Encoding]::new($false))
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

function Write-ClientPackagingSummary {
    param([System.Collections.Generic.List[object]]$Items)

    Write-Host ""
    Write-Host "Client packaging complete" -ForegroundColor Green
    Write-Host ("-" * 44) -ForegroundColor DarkGray

    foreach ($item in $Items) {
        if (-not ($item -is [hashtable]) -or -not $item.Platform) { continue }
        Write-Host ""
        Write-Host "  [$($item.Platform)]" -ForegroundColor Cyan
        if ($item.ZipPath) {
            Write-Host "    portable : $($item.ZipPath)"
        } elseif ($item.OutDir) {
            Write-Host "    portable : $($item.OutDir)"
        }
        if ($item.SetupExe) {
            Write-Host "    installer: $($item.SetupExe)"
        }
    }
    Write-Host ""
}

function Build-ClientPlatform {
    param(
        [string]$Ver,
        [hashtable]$Platform
    )

    $platId = $Platform.Id
    $outputName = "DevTool-$Ver-$platId"
    $outDir = Join-Path $RootDir "dist\$outputName"

    Write-Step "[$platId] $($Platform.Label) -> dist\$outputName"
    Set-InnoSetupVersion $Ver $outputName

    $buildArgs = @(
        "-ExecutionPolicy", "Bypass",
        "-File", (Join-Path $PackagingDir "build-portable.ps1"),
        "-OutputName", $outputName,
        "-Version", $Ver
    )
    if ($SkipPipCache) { $buildArgs += "-SkipPipCache" }
    & powershell @buildArgs | Out-Null

    if (-not (Test-Path $outDir)) {
        throw "Build failed: $outDir"
    }

    $result = @{
        Platform = $platId
        OutDir   = $outDir
        ZipPath  = $null
        SetupExe = $null
    }

    if ($platId -eq "win64" -and -not $SkipInstaller) {
        $setupExe = Join-Path $RootDir "dist\DevTool-$Ver-setup.exe"
        $iscc = Find-InnoSetupCompiler
        if ($iscc) {
            Write-Step "[$platId] Compile installer (Inno Setup)"
            & $iscc $IssPath | Out-Null
            if ($LASTEXITCODE -ne 0) {
                throw "Inno Setup failed (exit $LASTEXITCODE)"
            }
            if (Test-Path $setupExe) { $result.SetupExe = $setupExe }
        } else {
            Write-Host "Inno Setup not found, skipping .exe installer for win64" -ForegroundColor Yellow
        }
    }

    Write-Step "[$platId] Create portable zip"
    $zipPath = New-DistZipArchive -FolderPath $outDir -RemoveSource
    $result.ZipPath = $zipPath
    $result.OutDir = $null

    return $result
}

$ver = Read-VersionInput
Set-AppConfigVersion $ver

Write-Step "Version $ver | building $($ClientPlatforms.Count) platform(s)"
$built = [System.Collections.Generic.List[object]]::new()
foreach ($plat in $ClientPlatforms) {
    $result = Build-ClientPlatform -Ver $ver -Platform $plat
    [void]$built.Add($result)
}

Write-ClientPackagingSummary -Items $built
