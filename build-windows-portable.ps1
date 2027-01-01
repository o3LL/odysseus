#Requires -Version 5.1
<#
  Build a portable Windows distribution for Odysseus.

  Output layout:
    dist\Odysseus\Odysseus.exe
    dist\Odysseus\_internal\...

  Odysseus.spec lists the files that go into the build.

  The app then keeps using its normal filesystem layout when frozen.

  Usage:
    powershell -ExecutionPolicy Bypass -File .\build-windows-portable.ps1
#>

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Write-Step($msg) { Write-Host ""; Write-Host ("==> " + $msg) -ForegroundColor Cyan }
function Fail($msg) {
    Write-Host ""
    Write-Host ("ERROR: " + $msg) -ForegroundColor Red
    exit 1
}

Write-Step "Checking for Python"
$pyExe = $null
if (Test-Path ".\.venv\Scripts\python.exe") {
    $pyExe = (Resolve-Path ".\.venv\Scripts\python.exe").Path
} else {
    foreach ($c in @("py", "python")) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if ($cmd) { $pyExe = $cmd.Source; break }
    }
    if ($pyExe -like "*WindowsApps*python.exe") {
        $pyCmd = Get-Command py -ErrorAction SilentlyContinue
        if ($pyCmd) {
            $pyExe = $pyCmd.Source
        }
    }
}
if (-not $pyExe) {
    Fail "Python not found on PATH. Install Python 3.11.5+ (current maintained patch release recommended) first."
}
$pyVer = (& $pyExe -c "import sys; print('.'.join(map(str, sys.version_info[:3])))" 2>$null)
if ($pyVer) { $pyVer = $pyVer.Trim() }
& $pyExe -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11, 5) else 1)" 2>$null
if ($LASTEXITCODE -ne 0) {
    Fail ("Python {0} is below the minimum supported 3.11.5 (required for patched soupsieve>=4.0.0). Install a current maintained Python patch release." -f $pyVer)
}
Write-Host ("Using Python {0}: {1}" -f $pyVer, $pyExe)

Write-Step "Installing build dependencies"
& $pyExe -m pip install --quiet --require-hashes --only-binary=:all: --no-deps -r requirements-bootstrap.txt
if ($LASTEXITCODE -ne 0) { Fail "TLS build dependency bootstrap failed." }
& $pyExe -m pip install -r requirements.txt pyinstaller pystray Pillow
if ($LASTEXITCODE -ne 0) { Fail "Dependency install failed." }

Write-Step "Building portable exe bundle"
Remove-Item -Recurse -Force build, dist -ErrorAction SilentlyContinue

& $pyExe -m PyInstaller --noconfirm --clean Odysseus.spec
if ($LASTEXITCODE -ne 0) { Fail "PyInstaller build failed." }

foreach ($name in @("licenses", "THIRD_PARTY_PROVENANCE.json", "ACKNOWLEDGMENTS.md", "HARNESS_VERSION", "resources\skills", "static\index.html")) {
    if (-not (Test-Path (Join-Path "dist\Odysseus\_internal" $name))) { Fail "The build is missing $name." }
}

Write-Host ""
Write-Host "Build complete." -ForegroundColor Green
Write-Host "Portable app folder: $PSScriptRoot\dist\Odysseus" -ForegroundColor Green
Write-Host "Distribute the whole folder (or zip it) so static assets and scripts stay with the exe." -ForegroundColor Green