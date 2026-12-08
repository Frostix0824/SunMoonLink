# Phase B self-test: prove smlrender becomes a WS_CHILD of a foreign window,
# lands exactly on the requested slot rect, and sizes its swapchain to that rect.
# Usage: & .\test-embed.ps1            (uses Notepad as the fake host, no Electron needed)
param(
    [string]$Exe   = "D:\dev\SunMoonLink\core\build\Release\smlrender.exe",
    [string]$File  = "D:\dev\SunMoonLink\core\build\testdata\test.h264",
    [string]$Log   = "D:\dev\SunMoonLink\core\build\testdata\embed-test.log",
    [int]$SlotX = 40, [int]$SlotY = 80, [int]$SlotW = 800, [int]$SlotH = 450
)

Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class EW {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static IntPtr ChildByClass(IntPtr parent, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(parent, (h, p) => {
      var sb = new StringBuilder(256); GetClassName(h, sb, 256);
      if (sb.ToString() == cls) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static IntPtr ByClass(string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      var sb = new StringBuilder(256); GetClassName(h, sb, 256);
      if (sb.ToString() == cls) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@

Get-Process smlrender -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 400

# --- fake host: our own WinForms window (Notepad on Win11 exposes no HWND) ---
Add-Type -AssemblyName System.Windows.Forms
$fakeHost = New-Object System.Windows.Forms.Form
$fakeHost.Text = 'SunMoonLink fake host'
$fakeHost.StartPosition = 'Manual'
$fakeHost.Left = 200; $fakeHost.Top = 150; $fakeHost.Width = 1000; $fakeHost.Height = 700
$fakeHost.BackColor = [System.Drawing.Color]::FromArgb(20, 22, 28)
$fakeHost.Show()
[System.Windows.Forms.Application]::DoEvents()
$hostHwnd = $fakeHost.Handle
$hClient = New-Object EW+RECT
[EW]::GetClientRect($hostHwnd, [ref]$hClient) | Out-Null
$origin = New-Object EW+POINT
[EW]::ClientToScreen($hostHwnd, [ref]$origin) | Out-Null
Write-Output ("host hwnd = 0x{0:X}  client = {1}x{2}  screen origin = {3},{4}" -f `
    [int64]$hostHwnd, ($hClient.Right - $hClient.Left), ($hClient.Bottom - $hClient.Top), $origin.X, $origin.Y)

# --- launch the renderer as a child of that window (stdin stays open = parent alive) ---
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Exe
$psi.Arguments = "--child-of 0x{0:X} --slot-rect {1},{2},{3},{4} --file `"$File`" --loop --log `"$Log`"" -f `
    ([int64]$hostHwnd), $SlotX, $SlotY, $SlotW, $SlotH
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardError = $false
$psi.RedirectStandardOutput = $false
$p = [System.Diagnostics.Process]::Start($psi)

# keep the fake host responsive while we wait (its message loop lives in this script)
function Pump([int]$ms) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $ms) {
        [System.Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 15
    }
}

$child = [IntPtr]::Zero
for ($i = 0; $i -lt 40; $i++) {
    Pump 250
    $child = [EW]::ChildByClass($hostHwnd, "SunMoonLinkSmlrenderChild")
    if ($child -ne [IntPtr]::Zero) { break }
}
if ($child -eq [IntPtr]::Zero) {
    Write-Output "FAIL: smlrender child window never appeared"
    Write-Output "--- log tail ---"; Get-Content $Log -Tail 15
    exit 1
}

Pump 3000`n$parentOf = [EW]::GetParent($child)
$cRect = New-Object EW+RECT
[EW]::GetWindowRect($child, [ref]$cRect) | Out-Null

$expectLeft = $origin.X + $SlotX
$expectTop  = $origin.Y + $SlotY
$dx = [Math]::Abs($cRect.Left - $expectLeft)
$dy = [Math]::Abs($cRect.Top - $expectTop)
$dw = [Math]::Abs(($cRect.Right - $cRect.Left) - $SlotW)
$dh = [Math]::Abs(($cRect.Bottom - $cRect.Top) - $SlotH)

Write-Output ("child hwnd = 0x{0:X}  (host = 0x{1:X})" -f [int64]$child, [int64]$hostHwnd)
Write-Output ("child rect = ({0},{1}) {2}x{3}   expected = ({4},{5}) {6}x{7}" -f `
    $cRect.Left, $cRect.Top, ($cRect.Right-$cRect.Left), ($cRect.Bottom-$cRect.Top), `
    $expectLeft, $expectTop, $SlotW, $SlotH)
Write-Output ("deviation = dx {0}px  dy {1}px  dw {2}px  dh {3}px" -f $dx,$dy,$dw,$dh)

# --- screenshot the host so the slot can be eyeballed (GDI may miss the DXGI surface) ---
Add-Type -AssemblyName System.Drawing
$shot = [System.IO.Path]::ChangeExtension($Log, '.png')
$hostRect = New-Object EW+RECT
[EW]::GetWindowRect($hostHwnd, [ref]$hostRect) | Out-Null
$w = $hostRect.Right - $hostRect.Left; $h = $hostRect.Bottom - $hostRect.Top
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($hostRect.Left, $hostRect.Top, 0, 0, (New-Object System.Drawing.Size $w, $h))
$g.Dispose(); $bmp.Save($shot, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
Write-Output "screenshot -> $shot"

# --- move the slot dynamically through the stdin pipe, like Electron will ---
$p.StandardInput.WriteLine("rect 120 150 600 340")
$p.StandardInput.Flush()
Pump 2000
[EW]::GetWindowRect($child, [ref]$cRect) | Out-Null
Write-Output ("after 'rect 120 150 600 340' -> child rect = ({0},{1}) {2}x{3}" -f `
    $cRect.Left, $cRect.Top, ($cRect.Right-$cRect.Left), ($cRect.Bottom-$cRect.Top))

$p.StandardInput.WriteLine("quit")
$p.StandardInput.Flush()
$p.WaitForExit(8000) | Out-Null
Write-Output "exit code = $($p.ExitCode)"
Get-Process smlrender -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "LEFTOVER smlrender pid $($_.Id)" }
$fakeHost.Close()

Write-Output "`n=== log: attach + placement + swapchain ==="
Select-String -Path $Log -Pattern "parent hwnd|host client|attached:|child placed|ipc rect|ResizeBuffers|swapchain created|graph:|dpi=|exiting" |
    ForEach-Object { Write-Output ("  " + $_.Line) }
$bad = Select-String -Path $Log -Pattern "E |failed|fatal|0x8007" 
if ($bad) { Write-Output "`n!!! errors in log:"; $bad | ForEach-Object { Write-Output ("  " + $_.Line) } } else { Write-Output "`nno error lines in log" }
