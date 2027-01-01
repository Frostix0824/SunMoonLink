param([string]$Hwnd, [int]$Cmd = 6)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WW {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$h = [IntPtr]([Convert]::ToInt64($Hwnd, 16))
$ok = [WW]::ShowWindowAsync($h, $Cmd)
Start-Sleep -Milliseconds 600
Write-Output ("hwnd=" + $Hwnd + " cmd=" + $Cmd + " ok=" + $ok + " iconic=" + [WW]::IsIconic($h))
