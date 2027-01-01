param([string]$Out, [string]$Mode = 'client', [int]$X = 0, [int]$Y = 0, [int]$W = 0, [int]$H = 0)
# 卡9：截屏助手。Mode=client 截 SunMoonLink 主窗客户区（物理像素）；Mode=full 截全屏；Mode=rect 截指定区域
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Sm9Shot {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
}
"@
[Sm9Shot]::SetProcessDPIAware() | Out-Null
if($Mode -eq 'full'){
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  $bw = $b.Width; $bh = $b.Height
  Write-Output "saved $Out full=${bw}x${bh}"
  exit 0
}
if($Mode -eq 'rect'){
  $bmp = New-Object System.Drawing.Bitmap $W, $H
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $W, $H))
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Output "saved $Out rect=$X,$Y ${W}x${H}"
  exit 0
}
$p = Get-Process SunMoonLink -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq 'SunMoonLink' } | Select-Object -First 1
if(-not $p){ Write-Output 'NO_WINDOW'; exit 1 }
$h = [IntPtr]$p.MainWindowHandle
# 激活主窗到前台（否则豆包窗口会挡在 Electron 界面之上，只露出 topmost 原生画面子窗）
if([Sm9Shot]::GetForegroundWindow() -ne $h){
  [Sm9Shot]::keybd_event(0x12,0,0,[UIntPtr]::Zero); [Sm9Shot]::keybd_event(0x12,0,2,[UIntPtr]::Zero)
  [Sm9Shot]::ShowWindow($h,6) | Out-Null; Start-Sleep -Milliseconds 150
  [Sm9Shot]::ShowWindow($h,9) | Out-Null; Start-Sleep -Milliseconds 250
  [Sm9Shot]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 600
  $fg = [Sm9Shot]::GetForegroundWindow()
  Write-Output ("activate target=0x{0:X} fg=0x{1:X} ok={2}" -f [long]$h, [long]$fg, ([long]$fg -eq [long]$h))
}
$cr = New-Object Sm9Shot+RECT; [Sm9Shot]::GetClientRect($h,[ref]$cr) | Out-Null
$pt = New-Object Sm9Shot+POINT; $pt.X=0; $pt.Y=0; [Sm9Shot]::ClientToScreen($h,[ref]$pt) | Out-Null
$w = $cr.R - $cr.L; $hh = $cr.B - $cr.T
$bmp = New-Object System.Drawing.Bitmap $w, $hh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($pt.X, $pt.Y, 0, 0, (New-Object System.Drawing.Size $w, $hh))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "saved $Out client=${w}x${hh} origin=$($pt.X),$($pt.Y) pid=$($p.Id)"
