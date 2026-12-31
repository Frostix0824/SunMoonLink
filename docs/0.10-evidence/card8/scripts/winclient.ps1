# 0.10 卡8 取证：读取 SunMoonLink 主窗 Win32 外框 / 客户区屏幕原点 / 尺寸
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class W32C {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public static IntPtr Find(uint pid, string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
        if (sb.ToString() == title) { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Describe(IntPtr h) {
    RECT w, c; GetWindowRect(h, out w); GetClientRect(h, out c);
    POINT p = new POINT(); ClientToScreen(h, ref p);
    return string.Format("win={0},{1},{2}x{3} clientOrigin={4},{5} client={6}x{7}", w.Left, w.Top, w.Right-w.Left, w.Bottom-w.Top, p.X, p.Y, c.Right-c.Left, c.Bottom-c.Top);
  }
}
'@
$proc = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'SunMoonLink*' } | Select-Object -First 1
if (-not $proc) { throw 'SunMoonLink 进程不存在' }
$pid2 = [uint32]$proc.Id
$h = [W32C]::Find($pid2, 'SunMoonLink')
$hc = [W32C]::Find($pid2, 'SunMoonLink 全屏浮层')
$hm = [W32C]::Find($pid2, 'SunMoonLink')
"pid=$pid2 mainHwnd=0x$($h.ToString('X')) main: $([W32C]::Describe($h))"
if ($hc -ne [IntPtr]::Zero) { "chromeHwnd=0x$($hc.ToString('X')) chrome: $([W32C]::Describe($hc))" } else { 'chrome: none' }
$fg = [W32C]::GetForegroundWindow()
"foreground=0x$($fg.ToString('X'))"
