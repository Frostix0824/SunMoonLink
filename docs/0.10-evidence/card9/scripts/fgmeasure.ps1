# 0.10 卡9 取证：把前台切到指定窗口，并 5ms 轮询量出「SunMoonLink 全部窗降到它之下」的耗时。
# 判定：目标窗口在 EnumWindows z-order 顺序里排在所有 SunMoonLink 可见窗（主窗/浮层/画面/菜单）之上，
# 且这些 Electron 窗的 WS_EX_TOPMOST 均为 0。
# 用法： fgmeasure.ps1 -TitleMatch 'Notepad'
param([Parameter(Mandatory=$true)][string]$TitleMatch)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text; using System.Collections.Generic;
public class FGM9 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static long Now() { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }
  public static IntPtr Find(string sub) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      string t = sb.ToString();
      if (t.IndexOf(sub, StringComparison.OrdinalIgnoreCase) >= 0 && t.IndexOf("SunMoonLink", StringComparison.OrdinalIgnoreCase) < 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static bool IsOurs(IntPtr h, out bool topmost) {
    var t = new StringBuilder(512); GetWindowText(h, t, 512);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    string ts = t.ToString(), cs = c.ToString();
    bool ours = cs == "SunMoonLinkPicture" || ts.StartsWith("SunMoonLink");
    long ex = GetWindowLongPtr(h, -20).ToInt64();
    topmost = (ex & 0x8) != 0;
    return ours;
  }
  // 返回 "ok=1/0 ms=... fg=0x... detail=..."
  public static string Measure(IntPtr target, long tSet) {
    long t0 = Now();
    long dt0 = 0;
    while (true) {
      var order = new List<IntPtr>();
      EnumWindows((h, l) => { if (IsWindowVisible(h)) order.Add(h); return true; }, IntPtr.Zero);
      int ti = order.IndexOf(target);
      bool aboveAll = ti >= 0, topClear = true;
      var bad = new StringBuilder();
      for (int i = 0; i < order.Count; i++) {
        bool top; if (!IsOurs(order[i], out top)) continue;
        if (i < ti) { aboveAll = false; bad.Append(" idx" + i + "<t" + ti); }
        if (top) { topClear = false; bad.Append(" topmost@" + i); }
      }
      int fgIsTarget = GetForegroundWindow() == target ? 1 : 0;
      if (aboveAll && topClear && fgIsTarget == 1) {
        long dtSet = Now() - tSet; dt0 = Now() - t0;
        return "ok=1 dtFromSet=" + dtSet + "ms dtFromPoll=" + dt0 + "ms fgIsTarget=1 zAboveAll=1 topClear=1";
      }
      dt0 = Now() - t0;
      if (Now() - tSet > 2000) {
        return "ok=0 dtFromPoll=" + dt0 + "ms fgIsTarget=" + fgIsTarget + " zAboveAll=" + (aboveAll ? 1 : 0) + " topClear=" + (topClear ? 1 : 0) + " bad=" + bad.ToString();
      }
      System.Threading.Thread.Sleep(5);
    }
  }
  public static string Go(string sub) {
    IntPtr h = Find(sub);
    if (h == IntPtr.Zero) return "notfound";
    IntPtr fg = GetForegroundWindow();
    uint p; uint ft = GetWindowThreadProcessId(fg, out p); uint mt = GetCurrentThreadId();
    AttachThreadInput(mt, ft, true);
    long t0 = Now();
    SetForegroundWindow(h); BringWindowToTop(h);
    long tSet = Now();
    AttachThreadInput(mt, ft, false);
    string m = Measure(h, tSet);
    var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
    return "hwnd=0x" + h.ToInt64().ToString("X") + " tSet=" + tSet + " title=\"" + sb.ToString() + "\" " + m;
  }
}
'@
[FGM9]::Go($TitleMatch)
