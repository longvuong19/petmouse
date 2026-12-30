# Used by PetMouse.nsi. "stop" closes any running copy and notes older portable
# folders. "clean" moves those folders to the Recycle Bin after a good install.
param([string]$Phase, [string]$Target, [string]$List)
$ErrorActionPreference = 'SilentlyContinue'
if ($Phase -eq 'clean') {
    Add-Type -AssemblyName Microsoft.VisualBasic
    foreach ($folder in Get-Content -LiteralPath $List -Encoding UTF8) {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($folder, 'OnlyErrorDialogs', 'SendToRecycleBin')
    }
    exit 0
}
$session = (Get-Process -Id $PID).SessionId
# The "--watch" helper restores the system cursor, then exits by itself.
function Running {
    @(Get-CimInstance Win32_Process -Filter "Name='PetMouse.exe' OR Name='Input.exe'" | Where-Object {
        $_.ExecutablePath -and $_.SessionId -eq $session -and $_.CommandLine -notmatch '--watch' -and
        ($_.Name -eq 'PetMouse.exe' -or (Test-Path -LiteralPath (Join-Path (Split-Path (Split-Path $_.ExecutablePath)) 'PetMouse.exe')))
    })
}
function WaitGone([int]$seconds) {
    $end = (Get-Date).AddSeconds($seconds)
    while (@(Running).Count -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 250 }
}
$apps = @(Running | Where-Object Name -eq 'PetMouse.exe')
$paths = @($apps | ForEach-Object ExecutablePath)
$startup = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').'electron.app.PetMouse'
if ($startup -match '^"?(.+?\.exe)') { $paths += $Matches[1] }
# Only the folder our ZIP creates, never a folder the user named or shares.
$old = @($paths | ForEach-Object { Split-Path $_ } | Sort-Object -Unique | Where-Object {
    (Split-Path $_ -Leaf) -eq 'PetMouse-win32-x64' -and $_ -ne $Target -and
    (Test-Path -LiteralPath (Join-Path $_ 'resources\app.asar'))
})
[IO.File]::WriteAllLines($List, [string[]]$old)
# The input helper sees PetMouse close, shows the system cursor and exits.
$apps | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
WaitGone 4
Running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
WaitGone 4
if (@(Running).Count) { exit 1 }
Start-Sleep -Milliseconds 500
exit 0
