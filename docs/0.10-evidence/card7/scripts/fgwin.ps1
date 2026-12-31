# 0.10 卡7 取证：脚本方式把前台切到指定标题的窗口（不点鼠标）。用于「非点击切走」场景。
# 用法： & .\fgwin.ps1 -TitleMatch 'Notepad'
param([Parameter(Mandatory=$true)][string]$TitleMatch)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class FG7 {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static IntPtr Find(string sub) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      if (sb.ToString().IndexOf(sub, StringComparison.OrdinalIgnoreCase) >= 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Act(string sub) {
    IntPtr h = Find(sub);
    if (h == IntPtr.Zero) return "notfound";
    IntPtr fg = GetForegroundWindow();
    uint p; uint ft = GetWindowThreadProcessId(fg, out p); uint mt = GetCurrentThreadId();
    AttachThreadInput(mt, ft, true);
    bool ok = SetForegroundWindow(h); BringWindowToTop(h);
    AttachThreadInput(mt, ft, false);
    IntPtr now = GetForegroundWindow();
    var sb = new StringBuilder(256); GetWindowText(now, sb, 256);
    return "hwnd=0x" + h.ToInt64().ToString("X") + " ok=" + ok + " nowfg=\"" + sb.ToString() + "\"";
  }
}
'@
[FG7]::Act($TitleMatch)
