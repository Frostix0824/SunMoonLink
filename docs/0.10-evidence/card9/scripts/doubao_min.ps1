# 0.10 卡9 取证辅助：最小化覆盖全屏的豆包聊天窗（不改 SunMoonLink 任何窗口层级），取证结束后 -Restore 恢复。
# 用法： doubao_min.ps1 [-Restore]
param([switch]$Restore)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class DM9 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  public static IntPtr Find(string sub) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      string t = sb.ToString();
      if (t.IndexOf(sub, StringComparison.OrdinalIgnoreCase) >= 0 && t.IndexOf("SunMoonLink", StringComparison.OrdinalIgnoreCase) < 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Go(string sub, bool restore) {
    IntPtr h = Find(sub);
    if (h == IntPtr.Zero) return "notfound";
    if (restore) ShowWindow(h, 9); else ShowWindow(h, 6);
    return "hwnd=0x" + h.ToInt64().ToString("X") + (restore ? " restored" : " minimized");
  }
}
'@
[DM9]::Go('豆包', [bool]$Restore)
