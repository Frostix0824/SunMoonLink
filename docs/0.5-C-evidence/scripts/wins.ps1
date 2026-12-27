# 0.5-C：枚举 SunMoonLink 相关顶层窗口的顺序/矩形/topmost（判断客户端窗口与画面窗尺寸）
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WEnum {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static System.Collections.Generic.List<string> Dump() {
    var outp = new System.Collections.Generic.List<string>();
    EnumWindows((h, l) => {
      var sb = new StringBuilder(512);
      GetWindowTextW(h, sb, 512);
      var t = sb.ToString();
      if (t.Contains("SunMoonLink")) {
        RECT r; GetWindowRect(h, out r);
        int ex = GetWindowLong(h, -20);
        bool topmost = (ex & 0x8) != 0;
        outp.Add(string.Format("{0} | rect={1},{2},{3},{4} size={5}x{6} | topmost={7} | visible={8}",
          t, r.L, r.T, r.R, r.B, r.R - r.L, r.B - r.T, topmost, IsWindowVisible(h)));
      }
      return true;
    }, IntPtr.Zero);
    return outp;
  }
}
"@
[WEnum]::Dump() | ForEach-Object { $_ }
