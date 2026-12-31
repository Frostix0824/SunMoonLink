# 0.10 卡7 取证：按标题子串找顶层窗口并挪到指定矩形（不改 z-order、不改激活状态）
# 用法： & .\movewin.ps1 -TitleMatch 'Notepad' -X 30 -Y 160 -W 600 -H 720
param([Parameter(Mandatory=$true)][string]$TitleMatch, [int]$X = 0, [int]$Y = 0, [int]$W = 600, [int]$H = 700)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class MW7 {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public static IntPtr Find(string sub) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      string t = sb.ToString();
      if (t.IndexOf(sub, StringComparison.OrdinalIgnoreCase) >= 0 && t.IndexOf("SunMoonLink", StringComparison.OrdinalIgnoreCase) < 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
$hwnd = [MW7]::Find($TitleMatch)
if ($hwnd -eq [IntPtr]::Zero) { throw "window not found: $TitleMatch" }
# SWP_NOZORDER(0x4) | SWP_NOACTIVATE(0x10) | SWP_NOOWNERZORDER(0x200)
[MW7]::SetWindowPos($hwnd, [IntPtr]::Zero, $X, $Y, $W, $H, 0x4 -bor 0x10 -bor 0x200) | Out-Null
$hx = ([int64]$hwnd).ToString('X')
"moved hwnd=0x$hx -> $X,$Y,${W}x$H"

