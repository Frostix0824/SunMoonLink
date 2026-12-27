# 0.5-B7-2 evidence helper: move the real cursor with SendInput (absolute) and click.
# Usage: powershell -File ballinput.ps1 [-X 2512] [-Y 50] [-NoClick]
# Why SendInput: the chrome overlay window sits on setIgnoreMouseEvents(true,{forward:true});
# Electron's Windows forward path is a low level mouse hook, so synthetic moves must look
# like device input (SendInput), not SetCursorPos.
param([int]$X = 2512, [int]$Y = 50, [switch]$NoClick)
$ErrorActionPreference = 'Stop'

$sig = @'
using System;
using System.Runtime.InteropServices;
public class W32I {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public static uint Move(int x, int y) {
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    INPUT[] a = new INPUT[1];
    a[0].type = 0;
    a[0].mi.dx = (int)Math.Round(x * 65535.0 / sw);
    a[0].mi.dy = (int)Math.Round(y * 65535.0 / sh);
    a[0].mi.dwFlags = 0x0001 | 0x8000; /* MOVE | ABSOLUTE */
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint Button(uint flag) {
    INPUT[] a = new INPUT[1];
    a[0].type = 0;
    a[0].mi.dwFlags = flag;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@
if (-not ('W32I' -as [type])) { Add-Type -TypeDefinition $sig }

# approach from far away, then a small jitter, then the ball center:
# the overlay window only turns clickable after a forwarded pointermove lands on the ball,
# and one big jump sometimes arrives before the window switched.
[W32I]::Move([int]($X - 120), [int]($Y + 120)) | Out-Null
Start-Sleep -Milliseconds 130
[W32I]::Move([int]($X + 6), [int]($Y + 6)) | Out-Null
Start-Sleep -Milliseconds 130
[W32I]::Move($X, $Y) | Out-Null
Start-Sleep -Milliseconds 400

if (-not $NoClick) {
  $t0 = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  [W32I]::Button(0x0002) | Out-Null   # LEFTDOWN
  Start-Sleep -Milliseconds 30
  [W32I]::Button(0x0004) | Out-Null   # LEFTUP
  $t1 = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  [pscustomobject]@{ t0=$t0; t1=$t1; at=[DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'); x=$X; y=$Y } | ConvertTo-Json -Compress
}
