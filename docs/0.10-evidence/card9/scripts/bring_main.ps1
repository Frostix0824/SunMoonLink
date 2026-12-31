# 0.10 卡9 取证辅助：把 SunMoonLink 主窗提为前台并置顶（仅取证期间，不改应用状态；结束时 -RestoreNormal 还原）
# 与 card7/8 bring_app.ps1 的区别：这里不长期给主窗留 HWND_TOPMOST（避免 owned 画面窗跟着继承 topmost 干扰全屏浮层）。
param([switch]$RestoreNormal)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class BM9 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public static IntPtr Find(string exact) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      if (sb.ToString() == exact) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Go() {
    IntPtr h = Find("SunMoonLink");
    if (h == IntPtr.Zero) return "notfound";
    ShowWindow(h, 4); BringWindowToTop(h); SetForegroundWindow(h);
    return "hwnd=0x" + h.ToInt64().ToString("X") + " fg=" + (GetForegroundWindow() == h ? 1 : 0);
  }
}
'@
[BM9]::Go()
