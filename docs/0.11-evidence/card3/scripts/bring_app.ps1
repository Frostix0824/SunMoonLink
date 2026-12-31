# 0.10-A 卡2 取证：把 SunMoonLink 主窗提到最前（临时 HWND_TOPMOST），避免被其他窗口遮挡。
# 用法： powershell -File bring_app.ps1 [-RestoreNormal]
param([switch]$RestoreNormal)
$ErrorActionPreference = 'Stop'
if (-not ('W32Focus' -as [type])) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W32Focus {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static IntPtr FindMain(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var sb = new System.Text.StringBuilder(256); GetWindowText(h, sb, 256);
        if (sb.ToString() == "SunMoonLink") { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static IntPtr FindChrome(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var sb = new System.Text.StringBuilder(256); GetWindowText(h, sb, 256);
        if (sb.ToString() == "SunMoonLink 全屏浮层") { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
}
$proc = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'SunMoonLink*' } | Select-Object -First 1
if (-not $proc) { throw 'SunMoonLink 进程不存在' }
$h = [W32Focus]::FindMain([uint32]$proc.Id)
if ($h -eq [IntPtr]::Zero) { throw 'SunMoonLink 主窗不存在' }
$TOPMOST = [IntPtr](-1)
$NOTOPMOST = [IntPtr](-2)
$flags = 0x0001 -bor 0x0002 -bor 0x0040   # NOSIZE | NOMOVE | SHOWWINDOW
if ($RestoreNormal) {
  [W32Focus]::SetWindowPos($h, $NOTOPMOST, 0, 0, 0, 0, $flags) | Out-Null
} else {
  # 取证期间主窗保持置顶，避免被用户正在用的其他窗口盖住；随后立刻把浮层窗重新抬到主窗之上
  [W32Focus]::SetWindowPos($h, $TOPMOST, 0, 0, 0, 0, $flags) | Out-Null
  [W32Focus]::ShowWindow($h, 4) | Out-Null
  [W32Focus]::BringWindowToTop($h) | Out-Null
  [W32Focus]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 100
  $hc = [W32Focus]::FindChrome([uint32]$proc.Id)
  if ($hc -ne [IntPtr]::Zero) { [W32Focus]::SetWindowPos($hc, $TOPMOST, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010 -bor 0x0040) | Out-Null }
}
