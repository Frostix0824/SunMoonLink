# 0.12 卡5 冒烟：读已安装客户端主窗的外框/客户区像素（Win32 GetWindowRect / GetClientRect / GetDpiForWindow）
# 用法：pwsh -NoProfile -File docs\0.12-evidence\card5\scripts\win_rect.ps1
$sig = @'
using System; using System.Runtime.InteropServices;
public static class W32Card5 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
}
'@
Add-Type -TypeDefinition $sig -ErrorAction SilentlyContinue
$procs = Get-Process -Name SunMoonLink -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
foreach ($p in $procs) {
  $h = $p.MainWindowHandle
  $wr = New-Object W32Card5+RECT; $cr = New-Object W32Card5+RECT
  [W32Card5]::GetWindowRect($h, [ref]$wr) | Out-Null
  [W32Card5]::GetClientRect($h, [ref]$cr) | Out-Null
  "at=$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')"
  "pid=$($p.Id) title='$($p.MainWindowTitle)' exe=$($p.Path)"
  "windowRect: $($wr.Left),$($wr.Top) -> $($wr.Right),$($wr.Bottom)  size=$($wr.Right-$wr.Left)x$($wr.Bottom-$wr.Top)"
  "clientRect: $($cr.Right-$cr.Left)x$($cr.Bottom-$cr.Top)  dpi=$([W32Card5]::GetDpiForWindow($h))  zoomed=$([W32Card5]::IsZoomed($h))"
}
