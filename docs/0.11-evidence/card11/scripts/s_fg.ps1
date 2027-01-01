param([string]$Hwnd, [string]$Action = 'fg')
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class FG {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static string Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return r.L + "," + r.T + "," + r.R + "," + r.B; }
}
"@
$h = [IntPtr]([Convert]::ToInt64($Hwnd, 16))
if ($Action -eq 'fg') {
  if ([FG]::IsIconic($h)) { [void][FG]::ShowWindow($h, 9) }
  [void][FG]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 400
  "setfg=$Hwnd current=0x$('{0:X}' -f [FG]::GetForegroundWindow().ToInt64()) rect=$([FG]::Rect($h)) visible=$([FG]::IsWindowVisible($h)) min=$([FG]::IsIconic($h))"
} elseif ($Action -eq 'info') {
  "hwnd=$Hwnd rect=$([FG]::Rect($h)) visible=$([FG]::IsWindowVisible($h)) min=$([FG]::IsIconic($h))"
} elseif ($Action -eq 'min') {
  [void][FG]::ShowWindow($h, 6); Start-Sleep -Milliseconds 400; "min $Hwnd min=$([FG]::IsIconic($h))"
} elseif ($Action -eq 'restore') {
  [void][FG]::ShowWindow($h, 9); Start-Sleep -Milliseconds 400; "restore $Hwnd min=$([FG]::IsIconic($h)) rect=$([FG]::Rect($h))"
} elseif ($Action -eq 'max') {
  [void][FG]::ShowWindow($h, 3); Start-Sleep -Milliseconds 400; "max $Hwnd rect=$([FG]::Rect($h))"
}
