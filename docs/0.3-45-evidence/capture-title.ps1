# 0.3-45 三验收：按窗口标题抓图（被动抓取，不做任何输入）
# 用法：powershell -File capture-title.ps1 -Title "配对密码安全提示" -Out T10A-prompt.png
param(
  [string]$Title = '',
  [string]$TitleFile = '',
  [Parameter(Mandatory=$true)][string]$Out
)
if ($TitleFile) { $Title = [System.IO.File]::ReadAllText($TitleFile, [System.Text.Encoding]::UTF8).Trim() }
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Cap2 {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
[Win32Cap2]::SetProcessDPIAware() | Out-Null
$h = [Win32Cap2]::FindWindow($null, $Title)
if ($h -eq [IntPtr]::Zero) { throw "window not found: $Title" }
$r = New-Object Win32Cap2+RECT
[Win32Cap2]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $hgt = $r.Bottom - $r.Top
$bmp = New-Object System.Drawing.Bitmap $w, $hgt
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
[Win32Cap2]::PrintWindow($h, $hdc, 2) | Out-Null
$g.ReleaseHdc($hdc); $g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"$Title -> $Out ($w x $hgt)"
