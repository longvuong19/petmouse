# Runs on Windows in CI: the real input helper must hand over to Windows' own
# resize arrows at window edges, and draw its dot again everywhere else.
param([string]$Zip)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Test -Name Win -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct Info { public int size, flags; public IntPtr handle; public int x, y; }
delegate bool Each(IntPtr window, IntPtr data);
[DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr data);
[DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
[DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int id);
[DllImport("user32")] static extern bool GetCursorInfo(ref Info info);
[DllImport("user32")] static extern IntPtr LoadCursorW(IntPtr instance, IntPtr id);
[DllImport("user32")] public static extern IntPtr CopyIcon(IntPtr icon);
public static IntPtr System(int id) { return LoadCursorW(IntPtr.Zero, (IntPtr)id); }
public static IntPtr Current() { var i = new Info(); i.size = Marshal.SizeOf(i); GetCursorInfo(ref i); return i.handle; }
public static bool Dot(int id) {
    bool found = false;
    EnumWindows((w, _) => { int owner; GetWindowThreadProcessId(w, out owner); found |= owner == id && IsWindowVisible(w); return true; }, IntPtr.Zero);
    return found;
}
'@
$folder = Join-Path $env:RUNNER_TEMP 'cursor test'
Expand-Archive $Zip $folder
$start = [Diagnostics.ProcessStartInfo]::new("$folder\PetMouse-win32-x64\resources\Input.exe")
$start.RedirectStandardInput = $true
$start.UseShellExecute = $false
$helper = [Diagnostics.Process]::Start($start)
$form = [Windows.Forms.Form]::new()
$form.TopMost = $true
$form.StartPosition = 'Manual'
$form.SetBounds(200, 200, 400, 300)

function Use([bool]$overText) {
    $marker = '{"kind":"Ch\u1ea5m tr\u00f2n","color":0,"diameter":8,"inFront":true,"overText":' + "$overText".ToLower() + ',"capture":true}'
    $helper.StandardInput.WriteLine('{"active":true,"marker":' + $marker + '}')
    $helper.StandardInput.Flush()
}
$script:failed = 0
# Wait for the expected state, then make sure it lasts.
function Expect([string]$what, [bool]$dot, [IntPtr]$cursor = 0) {
    $good = 0
    for ($i = 0; $i -lt 150 -and $good -lt 15; $i++) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 20
        $match = [Test.Win]::Dot($helper.Id) -eq $dot -and ($cursor -eq 0 -or [Test.Win]::Current() -eq $cursor)
        $good = if ($match) { $good + 1 } else { 0 }
    }
    if ($good -ge 15) { Write-Host "ok  $what" }
    else { $script:failed++; Write-Host "FAILED: $what (dot: $([Test.Win]::Dot($helper.Id)), cursor: $([Test.Win]::Current()))" }
}
function MoveTo([int]$x, [int]$y) { [Windows.Forms.Cursor]::Position = [Drawing.Point]::new($x, $y) }
try {
    $form.Show(); $form.Activate()
    Use $false
    $centre = { MoveTo 400 380 }
    & $centre
    $arrow = [Test.Win]::System(32512)
    Expect 'dot replaces the arrow' $true $arrow
    $edges = @(
        @('left edge', 203, 350, 32644), @('right edge', 597, 350, 32644), @('bottom edge', 400, 497, 32645),
        @('bottom right corner', 596, 496, 32642), @('bottom left corner', 203, 496, 32643)
    )
    foreach ($edge in $edges) {
        MoveTo $edge[1] $edge[2]
        Expect "resize arrow at the $($edge[0])" $false ([Test.Win]::System($edge[3]))
        & $centre
        Expect "dot returns after the $($edge[0])" $true $arrow
    }
    foreach ($id in 32642, 32643, 32644, 32645) {
        $copy = [Test.Win]::CopyIcon([Test.Win]::System($id))
        $form.Cursor = [Windows.Forms.Cursor]::new($copy)
        Expect "an app's own copy of resize arrow $id is kept" $false $copy
    }
    foreach ($other in 'Hand', 'Cross', 'SizeAll', 'WaitCursor') {
        $form.Cursor = [Windows.Forms.Cursors]::$other
        Expect "dot still replaces $other" $true
    }
    $beam = [Test.Win]::System(32513)
    $form.Cursor = [Windows.Forms.Cursors]::IBeam
    Expect 'I-beam is kept' $false $beam
    Use $true
    Expect 'dot replaces the I-beam when that setting is off' $true $beam
    $form.Cursor = [Windows.Forms.Cursors]::SizeWE
    Expect 'resize arrows do not depend on the I-beam setting' $false ([Test.Win]::System(32644))
}
finally {
    $form.Dispose()
    $helper.StandardInput.Close()
    if (!$helper.WaitForExit(10000)) { $helper.Kill(); $script:failed++; Write-Host 'FAILED: helper did not exit' }
}
if ($script:failed) { throw "$script:failed cursor checks failed" }
