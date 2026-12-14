Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class W {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, int flags);
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$targetPids = @(Get-Process SunMoonLink -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$found = @()
$cb = [W+EnumProc]{
  param($h, $p)
  $pid2 = 0
  [void][W]::GetWindowThreadProcessId($h, [ref]$pid2)
  if ($script:targetPids -contains $pid2 -and [W]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 256
    [void][W]::GetWindowTextW($h, $sb, 256)
    $r = New-Object W+RECT
    [void][W]::GetWindowRect($h, [ref]$r)
    $script:found += [pscustomobject]@{ h=$h; pid=$pid2; title=$sb.ToString(); w=($r.Right-$r.Left); ht=($r.Bottom-$r.Top); x=$r.Left; y=$r.Top }
  }
  return $true
}
[void][W]::EnumWindows($cb, [IntPtr]::Zero)
$script:found | Format-Table -AutoSize

$big = $script:found | Sort-Object { $_.w * $_.ht } -Descending | Select-Object -First 1
if (-not $big) { "no visible window"; exit 1 }
[void][W]::ShowWindow($big.h, 9)
[void][W]::SetForegroundWindow($big.h)
Start-Sleep 2
$bmp = New-Object System.Drawing.Bitmap($big.w, $big.ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
[void][W]::ShowWindow($big.h, 9)
[void][W]::SetForegroundWindow($big.h)
Start-Sleep 3
$g.CopyFromScreen($big.x, $big.y, 0, 0, $bmp.Size)
$g.Dispose()
$out = "D:\dev\SunMoonLink\docs\0.3-41-evidence\t2-physical-window.png"
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
"window shot: {0} bytes, {1}x{2}, title='{3}'" -f (Get-Item $out).Length, $big.w, $big.ht, $big.title
