param([Parameter(Mandatory=$true)][string]$Out, [string]$ProcName = 'electron')
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class W2 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$targetPids = @(Get-Process $ProcName -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$script:found = @()
$cb = [W2+EnumProc]{
  param($h, $p)
  $pid2 = 0
  [void][W2]::GetWindowThreadProcessId($h, [ref]$pid2)
  if ($script:targetPids -contains $pid2 -and [W2]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 256
    [void][W2]::GetWindowTextW($h, $sb, 256)
    $r = New-Object W2+RECT
    [void][W2]::GetWindowRect($h, [ref]$r)
    if (($r.Right - $r.Left) -gt 200 -and ($r.Bottom - $r.Top) -gt 200) {
      $script:found += [pscustomobject]@{ h=$h; pid=$pid2; title=$sb.ToString(); w=($r.Right-$r.Left); ht=($r.Bottom-$r.Top); x=$r.Left; y=$r.Top }
    }
  }
  return $true
}
[void][W2]::EnumWindows($cb, [IntPtr]::Zero)
$big = $script:found | Sort-Object { $_.w * $_.ht } -Descending | Select-Object -First 1
if (-not $big) { "no visible window"; exit 1 }
[void][W2]::ShowWindow($big.h, 9)
[void][W2]::SetForegroundWindow($big.h)
Start-Sleep 2
$bmp = New-Object System.Drawing.Bitmap($big.w, $big.ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($big.x, $big.y, 0, 0, $bmp.Size)
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
"shot: {0} bytes, {1}x{2}, title='{3}'" -f (Get-Item $Out).Length, $big.w, $big.ht, $big.title
