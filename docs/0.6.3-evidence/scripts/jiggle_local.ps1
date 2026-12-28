param([int]$Seconds = 70, [int]$IntervalMs = 6, [int]$X0 = 880, [int]$Y0 = 560, [int]$W = 760, [int]$H = 420)
# 0.6.2 evidence helper: 用真实 SendInput 绝对移动在本机画面区内绕 8 字轨迹移动本机指针，
# 让被控端档（占据绝对定位）把连续移动发给主机 -> 主机桌面每帧变化，给 1080P60 帧率测量造画面源。
$ErrorActionPreference = 'Stop'
if (-not ('W32Jg' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class W32Jg {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public static uint Abs(int x, int y) {
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    int nx = (int)Math.Round(x * 65535.0 / (sw - 1));
    int ny = (int)Math.Round(y * 65535.0 / (sh - 1));
    INPUT[] a = new INPUT[1]; a[0].type = 0; a[0].mi.dx = nx; a[0].mi.dy = ny; a[0].mi.dwFlags = 0x0001 | 0x8000;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@
}
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$i = 0
while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
  $t = $sw.Elapsed.TotalSeconds * 2 * [Math]::PI
  $x = [int]($X0 + $W * (0.5 + 0.45 * [Math]::Sin($t * 1.3)))
  $y = [int]($Y0 + $H * (0.5 + 0.45 * [Math]::Sin($t * 2.1 + 1.0)))
  [W32Jg]::Abs($x, $y) | Out-Null
  $i++
  Start-Sleep -Milliseconds $IntervalMs
}
"jiggle sent=$i elapsed=$([Math]::Round($sw.Elapsed.TotalSeconds,1))s at=$([DateTimeOffset]::Now.ToString('HH:mm:ss.fff'))"