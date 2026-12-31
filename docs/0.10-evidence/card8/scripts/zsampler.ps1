# 0.10 卡7 取证：高频采样桌面 z-order 中各方窗口的先后（EnumWindows 从上到下）与前台窗口
# 用法： & .\zsampler.ps1 [-Samples 24] [-IntervalMs 50] [-Out <txt>]
param([int]$Samples = 24, [int]$IntervalMs = 50, [string]$Out = '')
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class ZS {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public static string Snap() {
    StringBuilder sb = new StringBuilder();
    IntPtr f = GetForegroundWindow();
    var ft = new StringBuilder(128); GetWindowText(f, ft, 128);
    sb.Append("fg=\"" + ft.ToString() + "\"");
    int i = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      var t = new StringBuilder(128); GetWindowText(h, t, 128);
      string cn = c.ToString(), tn = t.ToString();
      long ex = GetWindowLongPtr(h, -20).ToInt64(); bool top = (ex & 0x8) != 0;
      string tag = null;
      if (tn.IndexOf("Notepad") >= 0) tag = "Notepad";
      else if (cn == "SunMoonLinkPicture") tag = "SLPicture";
      else if (tn == "SunMoonLink") tag = "SLwin";
      else if (tn.IndexOf("ZT_") == 0) tag = tn;
      if (tag != null) sb.Append(" " + tag + "@z" + i + (top ? "(topmost)" : ""));
      i++;
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }
}
'@
$lines = @()
1..$Samples | ForEach-Object {
  $t = [DateTime]::Now.ToString('HH:mm:ss.fff')
  $lines += "$t $([ZS]::Snap())"
  Start-Sleep -Milliseconds $IntervalMs
}
if ($Out) { $lines | Set-Content -Encoding UTF8 $Out }
$lines | ForEach-Object { $_ }
