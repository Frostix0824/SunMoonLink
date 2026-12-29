# 0.6.4-B evidence: real left-button drag on the client desktop (SendInput, DPI-aware physical coords).
# Usage: drag_window.ps1 -From 600,318 -To 1200,800 -DurationMs 1800
param(
  [Parameter(Mandatory=$true)][string]$From,
  [Parameter(Mandatory=$true)][string]$To,
  [int]$DurationMs = 1800,
  [int]$HoldBeforeMs = 160,
  [int]$HoldAfterMs = 160
)
$ErrorActionPreference = 'Stop'
if (-not ('W32Drag064' -as [type])) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W32Drag064 {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void Awake() { SetProcessDPIAware(); }
  static uint Send(uint flags, int x, int y) {
    INPUT[] a = new INPUT[1]; a[0].type = 0;
    a[0].mi.dx = (int)Math.Round(x * 65535.0 / (GetSystemMetrics(0) - 1));
    a[0].mi.dy = (int)Math.Round(y * 65535.0 / (GetSystemMetrics(1) - 1));
    a[0].mi.dwFlags = flags;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint MoveAbs(int x,int y){ return Send(0x0001|0x8000, x, y); }
  public static uint Down(int x,int y){ return Send(0x0002, x, y); }
  public static uint Up(int x,int y){ return Send(0x0004, x, y); }
  public static string Pos(){ POINT p; GetCursorPos(out p); return p.X+","+p.Y; }
  public static string Scr(){ return GetSystemMetrics(0)+"x"+GetSystemMetrics(1); }
}
'@
}
[W32Drag064]::Awake() | Out-Null
$a = $From -split ','; $b = $To -split ','
$sx=[int]$a[0]; $sy=[int]$a[1]; $ex=[int]$b[0]; $ey=[int]$b[1]
[W32Drag064]::MoveAbs($sx,$sy) | Out-Null; Start-Sleep -Milliseconds 150
"screen=$([W32Drag064]::Scr()) start=$([W32Drag064]::Pos())"
[W32Drag064]::Down($sx,$sy) | Out-Null; Start-Sleep -Milliseconds $HoldBeforeMs
$sw=[System.Diagnostics.Stopwatch]::StartNew()
$n=[Math]::Max(1,[int]($DurationMs/20))
for($i=1;$i -le $n;$i++){
  $x=[int]($sx + ($ex-$sx)*$i/$n); $y=[int]($sy + ($ey-$sy)*$i/$n)
  [W32Drag064]::MoveAbs($x,$y) | Out-Null
  $target=$i*20; while($sw.ElapsedMilliseconds -lt $target){ Start-Sleep -Milliseconds 1 }
}
Start-Sleep -Milliseconds $HoldAfterMs
[W32Drag064]::Up($ex,$ey) | Out-Null
Start-Sleep -Milliseconds 120
"end=$([W32Drag064]::Pos()) elapsed=$($sw.ElapsedMilliseconds)ms"