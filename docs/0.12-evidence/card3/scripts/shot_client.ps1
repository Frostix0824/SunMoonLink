param([string]$Out, [string]$Title = "SunMoonLink")
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class SMShot {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
}
"@
$p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq $Title } | Select-Object -First 1
if(-not $p){ Write-Output "NO_WINDOW"; exit 1 }
$h = $p.MainWindowHandle
$cr = New-Object SMShot+RECT; [SMShot]::GetClientRect($h,[ref]$cr) | Out-Null
$pt = New-Object SMShot+POINT; $pt.X=0; $pt.Y=0; [SMShot]::ClientToScreen($h,[ref]$pt) | Out-Null
$w = $cr.R - $cr.L; $hh = $cr.B - $cr.T
$bmp = New-Object System.Drawing.Bitmap $w, $hh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($pt.X, $pt.Y, 0, 0, (New-Object System.Drawing.Size $w, $hh))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "saved $Out client=${w}x${hh} origin=$($pt.X),$($pt.Y) pid=$($p.Id)"
