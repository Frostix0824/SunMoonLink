# 0.5-B7 取证：顶层窗口 z 序 + 尺寸快照（EnumWindows 顺序即 Z 序，第 1 项在最上）
# 用法： powershell -File zorder.ps1 [-OutFile <路径.txt>]
param([string]$OutFile = '')
$ErrorActionPreference = 'Stop'
$sig = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class ZW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<string> Dump() {
    var rows = new List<string>();
    int i = 0;
    EnumWindows((h, l) => {
      i++;
      if (!IsWindowVisible(h)) return true;
      int len = GetWindowTextLength(h);
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      RECT r; GetWindowRect(h, out r);
      uint pid = 0; GetWindowThreadProcessId(h, out pid);
      long ex = GetWindowLong(h, -20); // GWL_EXSTYLE
      bool topmost = (ex & 0x8) != 0;
      bool layered = (ex & 0x80000) != 0;
      string t = sb.ToString();
      if (t.Length == 0) return true;
      rows.Add(string.Format("{0:D3} hwnd=0x{1:X} pid={2} topmost={3} layered={4} rect={5},{6},{7},{8} size={9}x{10} title={11}",
        i, h.ToInt64(), pid, (topmost?1:0), (layered?1:0), r.Left, r.Top, r.Right, r.Bottom, (r.Right-r.Left), (r.Bottom-r.Top), t));
      return true;
    }, IntPtr.Zero);
    return rows;
  }
}
'@
if (-not ('ZW' -as [type])) { Add-Type -TypeDefinition $sig }
$rows = [ZW]::Dump()
$rows | ForEach-Object { $_ }
if ($OutFile) { [IO.File]::WriteAllLines($OutFile, $rows, (New-Object System.Text.UTF8Encoding($false))) }
