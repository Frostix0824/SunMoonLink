# 0.6.4-B evidence: fast back-and-forth real OS mouse moves (SendInput absolute) across the picture/screen.
# Usage: fast_move.ps1 [-DurationSec 30] [-X0 10] [-Y0 10] [-X1 2550] [-Y1 1425] [-Steps 200] [-StepDelayMs 1] [-Rows "10,718,1425,48,20,14"]
param(
  [int]$DurationSec = 30,
  [int]$X0 = 10,
  [int]$Y0 = 10,
  [int]$X1 = 2550,
  [int]$Y1 = 1425,
  [int]$Steps = 200,
  [double]$StepDelayMs = 0,
  [string]$Rows = ''
)
$ErrorActionPreference = 'Stop'
if (-not ('W32FastMove064' -as [type])) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W32FastMove064 {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  static uint Abs(int x, int y) {
    INPUT[] a = new INPUT[1]; a[0].type = 0;
    a[0].mi.dx = (int)Math.Round(x * 65535.0 / (GetSystemMetrics(0) - 1));
    a[0].mi.dy = (int)Math.Round(y * 65535.0 / (GetSystemMetrics(1) - 1));
    a[0].mi.dwFlags = 0x0001 | 0x8000;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint Move(int x, int y) { return Abs(x, y); }
}
'@
}
$ys = if ($Rows) { $Rows -split ',' | ForEach-Object { [int]$_ } } else { @($Y0, [int](($Y0 + $Y1) / 2), $Y1, 48, 20, $Y0 + 4) }
$t0 = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
$end = $t0 + $DurationSec * 1000
"START $t0 rows=$($ys -join ',') steps=$Steps delay=$StepDelayMs"
$i = 0
while ([DateTimeOffset]::Now.ToUnixTimeMilliseconds() -lt $end) {
  $y = $ys[$i % $ys.Count]
  for ($k = 0; $k -le $Steps; $k++) {
    $x = if (($i % 2) -eq 0) { [int]($X0 + ($X1 - $X0) * $k / $Steps) } else { [int]($X1 - ($X1 - $X0) * $k / $Steps) }
    [W32FastMove064]::Move($x, $y) | Out-Null
    if ($StepDelayMs -gt 0) { Start-Sleep -Milliseconds $StepDelayMs }
  }
  $i++
  if (([DateTimeOffset]::Now.ToUnixTimeMilliseconds()) -ge $end) { break }
}
$t1 = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
"END $t1 sweeps=$i"