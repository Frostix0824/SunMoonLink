param([string]$Out)
# 卡9：直接截 SunMoonLink 主窗客户区（物理像素），不抢前台、不激活
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Sm9Snap {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
}
"@
[Sm9Snap]::SetProcessDPIAware() | Out-Null
$p = Get-Process SunMoonLink -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq 'SunMoonLink' } | Select-Object -First 1
if(-not $p){ Write-Output 'NO_WINDOW'; exit 1 }
$h = [IntPtr]$p.MainWindowHandle
$cr = New-Object Sm9Snap+RECT; [Sm9Snap]::GetClientRect($h,[ref]$cr) | Out-Null
$pt = New-Object Sm9Snap+POINT; $pt.X=0; $pt.Y=0; [Sm9Snap]::ClientToScreen($h,[ref]$pt) | Out-Null
$w = $cr.R - $cr.L; $hh = $cr.B - $cr.T
$bmp = New-Object System.Drawing.Bitmap $w, $hh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($pt.X, $pt.Y, 0, 0, (New-Object System.Drawing.Size $w, $hh))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ("saved {0} client={1}x{2} origin={3},{4}" -f $Out,$w,$hh,$pt.X,$pt.Y)
