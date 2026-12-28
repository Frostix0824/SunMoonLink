param(
  [Parameter(Mandatory=$true)][int]$ProcessId,
  [int]$X = -1,
  [int]$Y = -1,
  [switch]$Click,
  [int]$RelDx = 0,
  [int]$RelDy = 0
)
$ErrorActionPreference = 'Stop'
if (-not ('ActW63' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class ActW63 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X,Y;}
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT{public int dx,dy; public uint mouseData,dwFlags,time; public IntPtr dwExtraInfo;}
  [StructLayout(LayoutKind.Sequential)] public struct INPUT{public uint type; public MOUSEINPUT mi;}
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  static uint SendMouse(uint flags, int dx, int dy){ INPUT[] a = new INPUT[1]; a[0].type=0; a[0].mi.dx=dx; a[0].mi.dy=dy; a[0].mi.dwFlags=flags; return SendInput(1, a, Marshal.SizeOf(typeof(INPUT))); }
  public static string Focus(IntPtr h){
    uint pid=0; uint fgT = GetWindowThreadProcessId(GetForegroundWindow(), out pid); uint me = GetCurrentThreadId();
    AttachThreadInput(me, fgT, true); keybd_event(0x12,0,0,UIntPtr.Zero); bool ok = SetForegroundWindow(h); keybd_event(0x12,0,2,UIntPtr.Zero); AttachThreadInput(me, fgT, false);
    return "ok=" + ok + " fg=0x" + GetForegroundWindow().ToInt64().ToString("X") + " want=0x" + h.ToInt64().ToString("X");
  }
  public static void MoveAbs(int x, int y){
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    POINT p; GetCursorPos(out p); int sx = p.X, sy = p.Y;
    for(int i=1;i<=12;i++){ int nx = (int)Math.Round(sx + (x - sx) * i / 12.0); int ny = (int)Math.Round(sy + (y - sy) * i / 12.0); int ax = (int)Math.Round(nx * 65535.0 / (sw - 1)); int ay = (int)Math.Round(ny * 65535.0 / (sh - 1)); SendMouse(0x0001 | 0x8000, ax, ay); System.Threading.Thread.Sleep(12); }
    int fx = (int)Math.Round(x * 65535.0 / (sw - 1)); int fy = (int)Math.Round(y * 65535.0 / (sh - 1)); SendMouse(0x0001 | 0x8000, fx, fy); System.Threading.Thread.Sleep(40);
  }
  public static void RelMove(int dx, int dy){ mouse_event(0x0001, dx, dy, 0, UIntPtr.Zero); }
  public static void Click(){ SendMouse(0x0002,0,0); System.Threading.Thread.Sleep(45); SendMouse(0x0004,0,0); System.Threading.Thread.Sleep(120); }
  public static string Pos(){ POINT p; GetCursorPos(out p); return p.X + "," + p.Y; }
}
'@
}
$p = Get-Process -Id $ProcessId -ErrorAction Stop
[ActW63]::Focus($p.MainWindowHandle) | Write-Output
Start-Sleep -Milliseconds 250
if ($X -ge 0 -and $Y -ge 0) { [ActW63]::MoveAbs($X, $Y) }
if ($RelDx -ne 0 -or $RelDy -ne 0) { [ActW63]::RelMove($RelDx, $RelDy) }
if ($Click) { [ActW63]::Click() }
Start-Sleep -Milliseconds 150
Write-Output ("pos=" + [ActW63]::Pos())