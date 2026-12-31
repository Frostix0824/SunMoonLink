# 0.10 卡5 取证：真实 OS 级鼠标/键盘注入（SendInput / keybd_event，与物理设备同路径）。
# 用法：
#   c5input.ps1 -Op click   -X 1500 -Y 800 [-HoldMs 60]
#   c5input.ps1 -Op down    -X 1500 -Y 800
#   c5input.ps1 -Op up      -X 1500 -Y 800
#   c5input.ps1 -Op move    -X 1500 -Y 800
#   c5input.ps1 -Op rightclick -X 1500 -Y 800
#   c5input.ps1 -Op esc
# 绝对移动走 SendInput(INPUT_MOUSE, MOUSEEVENTF_MOVE|ABSOLUTE) 0..65535 归一化；不用 SetCursorPos（不产生低级钩子/原始输入）。
param([Parameter(Mandatory=$true)][string]$Op, [int]$X = -1, [int]$Y = -1, [int]$HoldMs = 60, [int]$Steps = 6, [int]$IntervalMs = 12)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$sig = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class C5In {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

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
    // 分几步移动，让原始输入/钩子看到轨迹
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
  public static string Pos() { POINT p; GetCursorPos(out p); return p.X + "," + p.Y; }
  public static void Esc() {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].u.ki.wVk = 0x1B; a[0].u.ki.wScan = 0x01; a[0].u.ki.dwFlags = 0x0008;
    a[1].type = 1; a[1].u.ki.wVk = 0x1B; a[1].u.ki.wScan = 0x01; a[1].u.ki.dwFlags = 0x0008 | 0x0002;
    uint r = SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
    if (r != 2) throw new Exception("SendInput esc failed err=" + Marshal.GetLastWin32Error());
  }
}
'@
if (-not ('C5In' -as [type])) { Add-Type -TypeDefinition $sig }
[C5In]::SetProcessDPIAware() | Out-Null

switch ($Op) {
  'move'  { [C5In]::MoveTo($X, $Y, $Steps, $IntervalMs); "move -> " + [C5In]::Pos() }
  'click' {
    [C5In]::MoveTo($X, $Y, $Steps, $IntervalMs)
    Start-Sleep -Milliseconds 40
    [C5In]::LeftDown(); Start-Sleep -Milliseconds $HoldMs; [C5In]::LeftUp()
    "click -> " + [C5In]::Pos()
  }
  'rightclick' {
    [C5In]::MoveTo($X, $Y, $Steps, $IntervalMs)
    Start-Sleep -Milliseconds 40
    [C5In]::RightDown(); Start-Sleep -Milliseconds $HoldMs; [C5In]::RightUp()
    "rightclick -> " + [C5In]::Pos()
  }
  'down' { [C5In]::MoveTo($X, $Y, $Steps, $IntervalMs); Start-Sleep -Milliseconds 40; [C5In]::LeftDown(); "down -> " + [C5In]::Pos() }
  'up'   { [C5In]::MoveTo($X, $Y, $Steps, $IntervalMs); Start-Sleep -Milliseconds 40; [C5In]::LeftUp(); "up -> " + [C5In]::Pos() }
  'esc'  { [C5In]::Esc(); "esc sent" }
  default { throw "unknown op $Op" }
}
