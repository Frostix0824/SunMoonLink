# 0.6.1 evidence helper: real OS pointer input via SendInput (same path as a physical mouse)
#   -MoveTo X Y [-Steps n] [-IntervalMs ms]   absolute move in n small steps
#   -Click [-ClickCount n]                    left down/up after move (or at current pos)
#   -Key ESC                                  press Escape via keybd_event
param(
  [string]$MoveTo = '',
  [int]$Steps = 12,
  [int]$IntervalMs = 12,
  [switch]$Click,
  [int]$ClickCount = 1,
  [string]$Key = ''
)
$ErrorActionPreference = 'Stop'
if (-not ('W32Ev' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class W32Ev {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static string Pos(){ POINT p; GetCursorPos(out p); return p.X+","+p.Y; }
  public static uint SendMouse(uint flags, int dx, int dy) {
    INPUT[] a = new INPUT[1]; a[0].type = 0;
    a[0].mi.dx = dx; a[0].mi.dy = dy; a[0].mi.dwFlags = flags;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint Abs(int x, int y) {
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    int nx = (int)Math.Round(x * 65535.0 / (sw - 1));
    int ny = (int)Math.Round(y * 65535.0 / (sh - 1));
    return SendMouse(0x0001 | 0x8000, nx, ny);
  }
  public static void Key(byte vk, bool up) { keybd_event(vk, 0, up ? 2u : 0u, UIntPtr.Zero); }
}
'@
}
$mv = @()
if ($MoveTo -match ',') { $mv = $MoveTo -split ',' | ForEach-Object { [int]$_ } }
if ($mv.Count -eq 2) {
  $p = New-Object W32Ev+POINT
  [W32Ev]::GetCursorPos([ref]$p) | Out-Null
  $sx = $p.X; $sy = $p.Y; $tx = $mv[0]; $ty = $mv[1]
  if ($Steps -lt 1) { $Steps = 1 }
  for ($i = 1; $i -le $Steps; $i++) {
    $x = [int][Math]::Round($sx + ($tx - $sx) * $i / $Steps)
    $y = [int][Math]::Round($sy + ($ty - $sy) * $i / $Steps)
    [W32Ev]::Abs($x, $y) | Out-Null
    Start-Sleep -Milliseconds $IntervalMs
  }
  [W32Ev]::Abs($tx, $ty) | Out-Null
  Start-Sleep -Milliseconds 40
}
if ($Click) {
  for ($c = 0; $c -lt $ClickCount; $c++) {
    [W32Ev]::SendMouse(0x0002, 0, 0) | Out-Null; Start-Sleep -Milliseconds 45
    [W32Ev]::SendMouse(0x0004, 0, 0) | Out-Null
    $waitMs = 120
    if ($ClickCount -gt 1) { $waitMs = 70 }
    Start-Sleep -Milliseconds $waitMs
  }
}
if ($Key -eq 'ESC') {
  [W32Ev]::Key(0x1B, $false); Start-Sleep -Milliseconds 60
  [W32Ev]::Key(0x1B, $true)
}
"done pos=$([W32Ev]::Pos()) at=$([DateTimeOffset]::Now.ToString('HH:mm:ss.fff'))"