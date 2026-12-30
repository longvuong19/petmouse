# Runs on Windows in CI: install over a running portable copy, then over itself.
param([string]$Setup, [string]$OldZip)
$ErrorActionPreference = 'Stop'
$target = "$env:LOCALAPPDATA\Programs\PetMouse"
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$prefs = "$env:APPDATA\PetMouse\preferences.json"
function Check([bool]$ok, [string]$what) { if (!$ok) { throw "FAILED: $what" }; Write-Host "ok  $what" }
function Until([scriptblock]$test, [int]$seconds = 20) {
    $end = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 250 }
    return $false
}
function Helper([string]$folder) {
    Get-CimInstance Win32_Process -Filter "Name='Input.exe'" |
        Where-Object { $_.ExecutablePath -eq "$folder\resources\Input.exe" -and $_.CommandLine -notmatch '--watch' }
}
function From([string]$folder) { @(Get-Process PetMouse, Input -ErrorAction Ignore | Where-Object { $_.Path -like "$folder\*" }) }
function Install {
    $p = Start-Process $Setup '/S' -PassThru
    if (!$p.WaitForExit(120000)) { throw 'FAILED: setup did not finish' }
    Check ($p.ExitCode -eq 0) "setup finished with exit code $($p.ExitCode)"
}
$base = Join-Path $env:RUNNER_TEMP 'portable folder'
Expand-Archive $OldZip $base
$old = "$base\PetMouse-win32-x64"
Set-Content "$base\mine.txt" 'keep'
New-Item -Force -ItemType Directory (Split-Path $prefs) | Out-Null
Set-Content $prefs '{"version":3,"pet":33}'
Start-Process "$old\PetMouse.exe" '--tray'
Check (Until { Helper $old }) 'old version is running'
Set-ItemProperty $run 'electron.app.PetMouse' "`"$old\PetMouse.exe`" --tray"

Install
Check (Test-Path "$target\PetMouse.exe") 'new version is installed'
Check (Until { !(From $old) }) 'old version was closed'
Check (!(Test-Path $old)) 'old folder was removed'
Check (Test-Path "$base\mine.txt") 'other files beside it were kept'
Check ((Get-ItemProperty $run).'electron.app.PetMouse' -eq "`"$target\PetMouse.exe`" --tray") 'launch at login opens the new version'
Check (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\PetMouse.lnk") 'Start menu shortcut exists'
Check ((Get-Content -Raw $prefs | ConvertFrom-Json).pet -eq 33) 'settings were kept'

Start-Process "$target\PetMouse.exe" '--tray'
Check (Until { Helper $target }) 'new version starts its input helper'
Start-Sleep 2
$first = (Helper $target).ProcessId
Stop-Process -Id $first -Force
Check (Until { $h = Helper $target; $h -and $h.ProcessId -ne $first }) 'a crashed input helper is started again'

Set-Content "$target\resources\stale.txt" 'x'
Install
Check (!(From $target)) 'running copy was closed before the update'
Check (!(Test-Path "$target\resources\stale.txt")) 'leftover files were removed'
Check (!(Test-Path "$target.old")) 'no backup folder was left'

Start-Process "$target\Uninstall.exe" '/S'
Check (Until { !(Test-Path $target) } 40) 'uninstall removes the app'
Check (!(Get-ItemProperty $run).'electron.app.PetMouse') 'uninstall turns off launch at login'
Check (Test-Path $prefs) 'uninstall keeps settings'
