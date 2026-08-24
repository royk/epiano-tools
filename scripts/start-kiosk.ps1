# Launches the sheetreader server and opens it fullscreen in kiosk mode.
# Intended to run at Windows logon (see README.md for autostart setup).

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Set-Location $root

# Start the server in the background.
Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden

# Give it a moment to bind before opening the browser.
Start-Sleep -Seconds 2

$port = 3131
$configPath = Join-Path $root 'config.json'
if (Test-Path $configPath) {
    try {
        $config = Get-Content $configPath -Raw | ConvertFrom-Json
        if ($config.port) { $port = $config.port }
    } catch {}
}

$candidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
)

$browser = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $browser) {
    Write-Error 'Could not find Chrome or Edge. Install one, or edit this script to point at your browser.'
    exit 1
}

Start-Process -FilePath $browser -ArgumentList @(
    '--kiosk',
    "http://localhost:$port",
    '--noerrdialogs',
    '--disable-infobars',
    '--disable-session-crashed-bubble',
    '--no-first-run'
)
