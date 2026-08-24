# Launches the sheetreader server and opens it fullscreen in kiosk mode.
# Intended to run at Windows logon (see README.md for autostart setup).
#
# Before starting, tries to update from git and rebuild if anything
# changed. Both steps are best-effort: a venue with no network (or a dirty
# working tree) must never block the show - any failure here just falls
# back to whatever code/build is already on disk.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Set-Location $root

function Update-FromGit {
    try {
        $before = (& git rev-parse HEAD).Trim()
        & git fetch --quiet origin
        if ($LASTEXITCODE -ne 0) { throw "git fetch failed (exit $LASTEXITCODE)" }
        & git merge --ff-only --quiet '@{u}'
        if ($LASTEXITCODE -ne 0) { throw "git merge --ff-only failed - local changes or diverged history? (exit $LASTEXITCODE)" }
        $after = (& git rev-parse HEAD).Trim()
        if ($after -ne $before) {
            Write-Host "[start-kiosk] updated $before -> $after"
            return $true
        }
        Write-Host '[start-kiosk] already up to date'
        return $false
    } catch {
        Write-Warning "[start-kiosk] skipping git update (offline, or working tree not clean?): $_"
        return $false
    }
}

function Invoke-Rebuild {
    try {
        Write-Host '[start-kiosk] installing dependencies...'
        & npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)" }
        Write-Host '[start-kiosk] building...'
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed (exit $LASTEXITCODE)" }
    } catch {
        Write-Warning "[start-kiosk] rebuild failed - starting with whatever's already in dist/: $_"
    }
}

if (Update-FromGit) {
    Invoke-Rebuild
}

# Start the server in the background. Minimized (not Hidden) so it still
# gets a taskbar/Task Manager entry - server.js sets its console title to
# "sheetreader-server" so it's easy to find and end/restart on purpose.
Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Minimized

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
