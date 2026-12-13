# 0.3-22 验证小工具：找主窗口、最小化/还原、截图
param([Parameter(Mandatory=$true)][string]$Action, [string]$Path)

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public struct RECT { public int L, T, R, B; }
}
'@

function Get-SmlHwnd {
  $p = Get-Process electron -ErrorAction SilentlyContinue |
       Where-Object { $_.MainWindowHandle -ne 0 } |
       Sort-Object StartTime -Descending | Select-Object -First 1
  if (-not $p) { return [IntPtr]::Zero }
  return $p.MainWindowHandle
}

switch ($Action) {
  'min' {
    $h = Get-SmlHwnd
    if ($h -eq [IntPtr]::Zero) { "NO_WINDOW"; exit 2 }
    [W]::ShowWindow($h, 6) | Out-Null   # SW_MINIMIZE
    Start-Sleep -Milliseconds 200
    "minimized hwnd=0x{0:X} iconic={1}" -f $h.ToInt64(), [W]::IsIconic($h)
  }
  'restore' {
    $h = Get-SmlHwnd
    if ($h -eq [IntPtr]::Zero) { "NO_WINDOW"; exit 2 }
    [W]::ShowWindow($h, 9) | Out-Null   # SW_RESTORE
    [W]::SetForegroundWindow($h) | Out-Null
    Start-Sleep -Milliseconds 300
    "restored hwnd=0x{0:X} iconic={1}" -f $h.ToInt64(), [W]::IsIconic($h)
  }
  'state' {
    $h = Get-SmlHwnd
    if ($h -eq [IntPtr]::Zero) { "NO_WINDOW"; exit 2 }
    "hwnd=0x{0:X} iconic={1}" -f $h.ToInt64(), [W]::IsIconic($h)
  }
  'shot' {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    "shot saved: $Path ($($vs.Width)x$($vs.Height))"
  }
  default { "unknown action: $Action"; exit 1 }
}