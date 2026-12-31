# 0.10 卡7 取证：桌面顶层可见窗口 z-order（EnumWindows 顺序 = 从上到下）+ WS_EX_TOPMOST 置顶位 + 当前前台窗口
# 用法： & .\zorder.ps1 [-Out <绝对路径.txt>]
param([string]$Out = '')
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class Z7 {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  public static string Describe(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    var t = new StringBuilder(512); GetWindowText(h, t, 512);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    RECT r; GetWindowRect(h, out r);
    long ex = GetWindowLongPtr(h, -20).ToInt64();
    bool top = (ex & 0x8) != 0;
    return String.Format("hwnd=0x{0:X} pid={1} topmost={2} rect={3},{4},{5},{6} size={7}x{8} class={9} title=\"{10}\"", h.ToInt64(), pid, top ? 1 : 0, r.L, r.T, r.R, r.B, r.R - r.L, r.B - r.T, c.ToString(), t.ToString());
  }
  public static string Dump() {
    var sb = new StringBuilder();
    IntPtr fg = GetForegroundWindow();
    sb.AppendLine("FOREGROUND " + Describe(fg));
    int i = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 8 || r.B - r.T < 8) return true;
      sb.AppendLine(String.Format("z{0:00} {1}", i++, Describe(h)));
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }
}
'@
$res = [Z7]::Dump()
if ($Out) { $res | Set-Content -Encoding UTF8 $Out } else { $res }
