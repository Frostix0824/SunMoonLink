# 0.5-B7-4 取证：系统级抓屏（同 scripts/shot.ps1），抓屏前把标题精确等于 SunMoonLink 的主窗置前，
# 避免抓到压在上面的本机其它窗口（如豆包）。只做 z 序置前，不改窗口尺寸/位置/最大化状态。
param(
  [Parameter(Mandatory=$true)][string]$Out,
  [string]$Title = 'SunMoonLink'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$sig = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class FS2 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static IntPtr Find(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int len = GetWindowTextLength(h);
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.ToString() == title) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
if (-not ('FS2' -as [type])) { Add-Type -TypeDefinition $sig }

$h = [FS2]::Find($Title)
if ($h -ne [IntPtr]::Zero) {
  [FS2]::ShowWindow($h, 4) | Out-Null          # SW_SHOWNOACTIVATE：不改尺寸位置
  [FS2]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 800
}

$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, (New-Object System.Drawing.Size($b.Width, $b.Height)))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)

$sm = New-Object System.Drawing.Bitmap 64, 36
$g2 = [System.Drawing.Graphics]::FromImage($sm)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
$g2.DrawImage($bmp, 0, 0, 64, 36)
$g2.Dispose()
$sum = 0.0; $sum2 = 0.0; $n = 0
for ($i = 0; $i -lt 64; $i++) { for ($j = 0; $j -lt 36; $j++) {
  $c = $sm.GetPixel($i, $j); $l = 0.299*$c.R + 0.587*$c.G + 0.114*$c.B
  $sum += $l; $sum2 += $l*$l; $n++ } }
$mean = [math]::Round($sum/$n, 2)
$std = [math]::Round([math]::Sqrt([math]::Max(0, $sum2/$n - ($sum/$n)*($sum/$n))), 2)
$sm.Dispose(); $bmp.Dispose()
"{0} size={1}x{2} meanL={3} sdL={4} fgTitle={5} hwnd=0x{6:X}" -f $Out, $b.Width, $b.Height, $mean, $std, $Title, $h.ToInt64()
