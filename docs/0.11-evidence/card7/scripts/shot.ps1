# 0.5-B7 取证：系统级抓屏（CopyFromScreen，能拍到 --child-of 原生子窗；CDP 截不到）
# 用法： powershell -File shot.ps1 -Out <绝对路径.png> [-NoForeground] [-Rect x,y,w,h]
param(
  [Parameter(Mandatory=$true)][string]$Out,
  [switch]$NoForeground,
  [string]$Rect = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$sig = @'
using System;
using System.Runtime.InteropServices;
public class W32S {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
if (-not ('W32S' -as [type])) { Add-Type -TypeDefinition $sig }

if (-not $NoForeground) {
  $p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($p) {
    # 只提前台/显示，绝不用 SW_RESTORE(9) —— 那会把最大化的窗口还原，等于篡改被测状态
    [W32S]::ShowWindow($p.MainWindowHandle, 4) | Out-Null   # SW_SHOWNOACTIVATE：不改尺寸位置
    [W32S]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 900
  }
}

if ($Rect) {
  $a = $Rect -split ','
  $x = [int]$a[0]; $y = [int]$a[1]; $w = [int]$a[2]; $h = [int]$a[3]
} else {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $x = $b.X; $y = $b.Y; $w = $b.Width; $h = $b.Height
}

$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)

# 亮度读数：缩到 64x36 再算（比逐像素快，且对黑屏判定足够）
$sm = New-Object System.Drawing.Bitmap 64, 36
$g2 = [System.Drawing.Graphics]::FromImage($sm)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
$g2.DrawImage($bmp, 0, 0, 64, 36)
$g2.Dispose()
$sum = 0.0; $sum2 = 0.0; $n = 0
for ($i = 0; $i -lt 64; $i++) {
  for ($j = 0; $j -lt 36; $j++) {
    $c = $sm.GetPixel($i, $j)
    $l = 0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B
    $sum += $l; $sum2 += $l * $l; $n++
  }
}
$mean = [math]::Round($sum / $n, 2)
$std = [math]::Round([math]::Sqrt([math]::Max(0, $sum2 / $n - ($sum / $n) * ($sum / $n))), 2)
$sm.Dispose()
$bmp.Dispose()
"{0} size={1}x{2} meanL={3} sdL={4}" -f $Out, $w, $h, $mean, $std
