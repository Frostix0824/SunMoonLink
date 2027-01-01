param([string]$Out = '')
# 卡9：读 SunMoonLink 主窗 Win32 外框 / 客户区 / 客户区原点（进程 DPI 感知，物理像素）
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Sm9Win {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
}
"@
[Sm9Win]::SetProcessDPIAware() | Out-Null
$p = Get-Process SunMoonLink -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq 'SunMoonLink' } | Select-Object -First 1
if(-not $p){ Write-Output '{"error":"no main window"}'; exit 1 }
$h = $p.MainWindowHandle
$wr = New-Object Sm9Win+RECT; [Sm9Win]::GetWindowRect($h,[ref]$wr) | Out-Null
$cr = New-Object Sm9Win+RECT; [Sm9Win]::GetClientRect($h,[ref]$cr) | Out-Null
$pt = New-Object Sm9Win+POINT; $pt.X=0; $pt.Y=0; [Sm9Win]::ClientToScreen($h,[ref]$pt) | Out-Null
$screens = [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { [ordered]@{ device=$_.DeviceName; bounds="$($_.Bounds.X),$($_.Bounds.Y) $($_.Bounds.Width)x$($_.Bounds.Height)"; workingArea="$($_.WorkingArea.X),$($_.WorkingArea.Y) $($_.WorkingArea.Width)x$($_.WorkingArea.Height)"; primary=$_.Primary } }
$o = [ordered]@{
  pid=$p.Id; hwnd=("0x{0:X}" -f $h.ToInt64());
  title=$p.MainWindowTitle;
  outerWindowRect=@{ x=$wr.L; y=$wr.T; w=($wr.R-$wr.L); h=($wr.B-$wr.T); r=$wr.R; b=$wr.B };
  clientRect=@{ w=($cr.R-$cr.L); h=($cr.B-$cr.T) };
  clientOrigin=@{ x=$pt.X; y=$pt.Y };
  frameDelta=@{ w=($wr.R-$wr.L-($cr.R-$cr.L)); h=($wr.B-$wr.T-($cr.B-$cr.T)); leftBorder=($pt.X-$wr.L); topBorder=($pt.Y-$wr.T); rightBorder=($wr.R-($pt.X+($cr.R-$cr.L))); bottomBorder=($wr.B-($pt.Y+($cr.B-$cr.T))) };
  maximized=[Sm9Win]::IsZoomed($h); visible=[Sm9Win]::IsWindowVisible($h);
  screens=$screens
}
$json = $o | ConvertTo-Json -Depth 6
if($Out){ $json | Set-Content -LiteralPath $Out -Encoding utf8 }
$json
