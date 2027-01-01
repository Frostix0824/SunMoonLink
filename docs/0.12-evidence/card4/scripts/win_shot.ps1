param([string]$Out, [string]$ProcName = "electron", [string]$Title = "SunMoonLink")
# 0.12-4 卡4 取证：按进程名+窗口标题抓主窗/独立窗真实画面（含原生视频画面层）
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class SMShot4 {
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
}
"@
$p = Get-Process -Name $ProcName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq $Title } | Select-Object -First 1
if(-not $p){ Write-Output "NO_WINDOW"; exit 1 }
$h = $p.MainWindowHandle
[SMShot4]::ShowWindow($h, 9) | Out-Null
[SMShot4]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 350
$cr = New-Object SMShot4+RECT; [SMShot4]::GetClientRect($h,[ref]$cr) | Out-Null
$pt = New-Object SMShot4+POINT; $pt.X=0; $pt.Y=0; [SMShot4]::ClientToScreen($h,[ref]$pt) | Out-Null
$w = $cr.R - $cr.L; $hh = $cr.B - $cr.T
$bmp = New-Object System.Drawing.Bitmap $w, $hh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($pt.X, $pt.Y, 0, 0, (New-Object System.Drawing.Size $w, $hh))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "saved $Out client=${w}x${hh} origin=$($pt.X),$($pt.Y) pid=$($p.Id)"
