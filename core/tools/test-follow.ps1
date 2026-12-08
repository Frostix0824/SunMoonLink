# T04 phase B acceptance: does the render overlay track the Electron window?
# Modes: drag / max / min / cross / all  (default all)
param([string]$Mode = "all")

Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Tf {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  public delegate bool Cb(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Cb cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref P p);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, uint f);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L,T,Rt,B; }
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X,Y; }
  public static IntPtr FindRender(uint pid) {
    IntPtr res = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr p) {
      uint q; GetWindowThreadProcessId(h, out q);
      if (q == pid && IsWindowVisible(h)) { R rc; GetWindowRect(h, out rc); if (rc.Rt - rc.L >= 64) res = h; }
      return true; }, IntPtr.Zero);
    return res;
  }
}
'@

# Make this test process per-monitor-v2 aware, otherwise Windows virtualizes its coordinates and
# a window we ask to be 1100 px wide becomes 2453 px on the 150% monitor.
$aware = [Tf]::SetProcessDpiAwarenessContext([IntPtr](-4))  # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
Write-Output ("test harness dpi aware: " + $aware)

$hostProc = Get-Process electron | Where-Object { $_.MainWindowTitle -eq 'SunMoonLink' } | Select-Object -First 1
$rendProc = Get-Process smlrender -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $hostProc) { Write-Output "FAIL: Electron window not found (start the app with SML_RENDER_AUTOMOUNT=1)"; exit 1 }
if (-not $rendProc) { Write-Output "FAIL: smlrender.exe not running (nothing mounted)"; exit 1 }

$hostH = [IntPtr]$hostProc.MainWindowHandle
$rendH = [Tf]::FindRender([uint32]$rendProc.Id)
Write-Output ("host=0x{0:X} render=0x{1:X}" -f [int64]$hostH, [int64]$rendH)

function HostClientOrigin {
  $p = New-Object Tf+P
  [Tf]::ClientToScreen($hostH, [ref]$p) | Out-Null
  return $p
}
function RR($h) { $r = New-Object Tf+R; [Tf]::GetWindowRect($h, [ref]$r) | Out-Null; return $r }

# The slot offset is fixed (rendered rect minus host client origin at the time we start).
$o0 = HostClientOrigin
$r0 = RR $rendH
$slotX = $r0.L - $o0.X
$slotY = $r0.T - $o0.Y
$slotW = $r0.Rt - $r0.L
$slotH = $r0.B - $r0.T
Write-Output ("baseline: host client origin=({0},{1}) render=({2},{3}) {4}x{5} -> slot offset=({6},{7})" -f $o0.X,$o0.Y,$r0.L,$r0.T,$slotW,$slotH,$slotX,$slotY)

$maxErr = 0
function LastPageRect {
  # The page's own getBoundingClientRect (physical px) as the renderer logged it.
  $lg = Get-ChildItem (Join-Path $PSScriptRoot "..\build\Release\logs") -Filter "smlrender_*.log" |
        Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $lg) { return $null }
  $line = Select-String -Path $lg.FullName -Pattern "ipc rect -> " | Select-Object -Last 1
  if (-not $line) { return $null }
  if ($line.Line -match "ipc rect -> (\d+),(\d+) (\d+)x(\d+)") {
    return [pscustomobject]@{ x = [int]$Matches[1]; y = [int]$Matches[2]; w = [int]$Matches[3]; h = [int]$Matches[4] }
  }
  return $null
}

function Sample([string]$label) {
  $o = HostClientOrigin
  $r = RR $rendH
  $page = LastPageRect
  $tag = ""
  if ($page) {
    $ex = $o.X + $page.x; $ey = $o.Y + $page.y
    $dxp = $r.L - $ex; $dyp = $r.T - $ey
    $dw = ($r.Rt - $r.L) - $page.w; $dh = ($r.B - $r.T) - $page.h
    $e = [Math]::Max([Math]::Max([Math]::Abs($dxp), [Math]::Abs($dyp)), [Math]::Max([Math]::Abs($dw), [Math]::Abs($dh)))
    if ($e -gt $script:maxErr) { $script:maxErr = $e }
    $tag = ("pageRect=({0},{1}) {2}x{3} | errVsPage=({4},{5},{6},{7})" -f $page.x,$page.y,$page.w,$page.h,$dxp,$dyp,$dw,$dh)
  }
  $vis = [Tf]::IsWindowVisible($rendH)
  $dpi = [Tf]::GetDpiForWindow($hostH)
  Write-Output ("{0,-16} clientOrigin=({1},{2}) render=({3},{4}) {5}x{6} vis={7} dpi={8} {9}" -f `
    $label,$o.X,$o.Y,$r.L,$r.T,($r.Rt-$r.L),($r.B-$r.T),$vis,$dpi,$tag)
}

if ($Mode -eq "all" -or $Mode -eq "drag") {
  $hr = RR $hostH
  $w = $hr.Rt - $hr.L; $h = $hr.B - $hr.T
  # 30 steps of 8 px, 25 ms apart: a normal drag is 60-ish px per 100 ms.
  for ($i = 1; $i -le 30; $i++) {
    [Tf]::SetWindowPos($hostH, [IntPtr]::Zero, $hr.L - 8 * $i, $hr.T - 4 * $i, $w, $h, 0x0014) | Out-Null
    Start-Sleep -Milliseconds 25
  }
  Start-Sleep -Milliseconds 300
  Sample "dragged"
}

if ($Mode -eq "all" -or $Mode -eq "max") {
  [Tf]::ShowWindow($hostH, 3) | Out-Null; Start-Sleep -Milliseconds 700; Sample "maximized"
  [Tf]::ShowWindow($hostH, 9) | Out-Null; Start-Sleep -Milliseconds 700; Sample "restored"
  [Tf]::ShowWindow($hostH, 6) | Out-Null; Start-Sleep -Milliseconds 700
  Write-Output ("minimized: render visible=" + [Tf]::IsWindowVisible($rendH) + " (expect False)")
  [Tf]::ShowWindow($hostH, 9) | Out-Null; Start-Sleep -Milliseconds 700; Sample "after-minimize"
}

if ($Mode -eq "all" -or $Mode -eq "cross") {
  # DISPLAY2 is the 150% scaled virtual screen: (-2560,0)-(0,1600)
  [Tf]::SetWindowPos($hostH, [IntPtr]::Zero, -2400, 200, 1100, 700, 0x0014) | Out-Null
  Start-Sleep -Milliseconds 900
  Sample "display2-150pct"
  [Tf]::SetWindowPos($hostH, [IntPtr]::Zero, 400, 150, 1100, 700, 0x0014) | Out-Null
  Start-Sleep -Milliseconds 900
  Sample "back-to-100pct"
}

Write-Output ("max |position error| = {0} px (acceptance: <=1)" -f $maxErr)
