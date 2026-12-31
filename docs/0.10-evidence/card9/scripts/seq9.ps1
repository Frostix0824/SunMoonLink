# 0.10 卡9 取证：单进程内按序发真实 OS 输入并打印每步 epoch 毫秒，保证 Esc→再点球 的间隔可精确控制。
# 用法： seq9.ps1 -Steps 'esc;wait:120;click:1500,120;wait:500;click:300,1200'
# 步骤：esc | click:x,y | rightclick:x,y | move:x,y | down:x,y | up:x,y | wait:ms
param([Parameter(Mandatory=$true)][string]$Steps)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class C9In {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void Init() { SetProcessDPIAware(); }
  static int SW() { return GetSystemMetrics(0); }
  static int SH() { return GetSystemMetrics(1); }
  static void SendMouse(uint flags, int dx, int dy) {
    INPUT[] a = new INPUT[1]; a[0].type = 0; a[0].u.mi.dx = dx; a[0].u.mi.dy = dy; a[0].u.mi.dwFlags = flags; a[0].u.mi.mouseData = 0;
    uint r = SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
    if (r != 1) throw new Exception("SendInput mouse failed err=" + Marshal.GetLastWin32Error());
  }
  static int NormX(int x) { return (int)Math.Round(x * 65535.0 / (SW() - 1)); }
  static int NormY(int y) { return (int)Math.Round(y * 65535.0 / (SH() - 1)); }
  public static void MoveTo(int x, int y, int steps, int intervalMs) {
    POINT p; GetCursorPos(out p);
    int x0 = p.X, y0 = p.Y;
    for (int i = 1; i <= steps; i++) {
      int mx = x0 + (x - x0) * i / steps;
      int my = y0 + (y - y0) * i / steps;
      SendMouse(0x0001 | 0x8000, NormX(mx), NormY(my));
      Thread.Sleep(intervalMs);
    }
  }
  public static void LeftDown() { SendMouse(0x0002, 0, 0); }
  public static void LeftUp() { SendMouse(0x0004, 0, 0); }
  public static void RightDown() { SendMouse(0x0008, 0, 0); }
  public static void RightUp() { SendMouse(0x0010, 0, 0); }
  public static long Now() { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }
  public static void Esc() {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].u.ki.wVk = 0x1B; a[0].u.ki.wScan = 0x01; a[0].u.ki.dwFlags = 0x0008;
    a[1].type = 1; a[1].u.ki.wVk = 0x1B; a[1].u.ki.wScan = 0x01; a[1].u.ki.dwFlags = 0x0008 | 0x0002;
    uint r = SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
    if (r != 2) throw new Exception("SendInput esc failed err=" + Marshal.GetLastWin32Error());
  }
}
'@
[C9In]::Init()
$sb = New-Object System.Text.StringBuilder
foreach ($raw in ($Steps -split ';')) {
  $s = $raw.Trim(); if (-not $s) { continue }
  $p = $s -split ':', 2
  $op = $p[0].ToLower()
  switch ($op) {
    'wait' { Start-Sleep -Milliseconds ([int]$p[1]) }
    'esc' { [C9In]::Esc(); [void]$sb.AppendLine([C9In]::Now().ToString() + " esc") }
    'move' { $c = $p[1] -split ','; [C9In]::MoveTo([int]$c[0], [int]$c[1], 1, 0); [void]$sb.AppendLine([C9In]::Now().ToString() + " move " + $p[1]) }
    'click' {
      $c = $p[1] -split ','; $x = [int]$c[0]; $y = [int]$c[1]
      [C9In]::MoveTo($x, $y, 1, 0); Start-Sleep -Milliseconds 30
      [C9In]::LeftDown(); $t1 = [C9In]::Now(); Start-Sleep -Milliseconds 40; [C9In]::LeftUp()
      [void]$sb.AppendLine($t1.ToString() + " click " + $p[1])
    }
    'rightclick' {
      $c = $p[1] -split ','; $x = [int]$c[0]; $y = [int]$c[1]
      [C9In]::MoveTo($x, $y, 1, 0); Start-Sleep -Milliseconds 30
      [C9In]::RightDown(); $t1 = [C9In]::Now(); Start-Sleep -Milliseconds 40; [C9In]::RightUp()
      [void]$sb.AppendLine($t1.ToString() + " rightclick " + $p[1])
    }
    'down' { $c = $p[1] -split ','; [C9In]::MoveTo([int]$c[0], [int]$c[1], 1, 0); Start-Sleep -Milliseconds 30; [C9In]::LeftDown(); [void]$sb.AppendLine([C9In]::Now().ToString() + " down " + $p[1]) }
    'up' { [C9In]::LeftUp(); [void]$sb.AppendLine([C9In]::Now().ToString() + " up") }
    default { throw "unknown op $op" }
  }
}
$sb.ToString().TrimEnd()
