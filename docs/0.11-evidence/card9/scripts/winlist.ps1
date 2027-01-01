Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@
$rows = New-Object System.Collections.Generic.List[object]
[W]::EnumWindows({ param($h,$l)
  if([W]::IsWindowVisible($h)){
    $sb = New-Object System.Text.StringBuilder 256
    [void][W]::GetWindowText($h, $sb, 256)
    $t = $sb.ToString()
    if($t -match 'SunMoonLink|独立窗口|全屏浮层') {
      $r = New-Object W+RECT
      [void][W]::GetWindowRect($h, [ref]$r)
      $rows.Add([pscustomobject]@{ hwnd=('0x{0:X}' -f $h.ToInt64()); title=$t; min=[W]::IsIconic($h); rect="$($r.L),$($r.T),$($r.R),$($r.B)" })
    }
  }
  return $true
}, [IntPtr]::Zero) | Out-Null
$rows | Format-Table -AutoSize | Out-String -Width 200
