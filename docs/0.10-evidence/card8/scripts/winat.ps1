# 0.10 卡7 取证：屏幕坐标 (X,Y) 处最上层可见窗口（WindowFromPoint → 根窗），用于证明「谁压在谁上面」
# 用法： & .\winat.ps1 -X 850 -Y 600
param([int]$X = 0, [int]$Y = 0)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public class WA7 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static string At(int x, int y) {
    POINT p; p.X = x; p.Y = y;
    IntPtr h = WindowFromPoint(p);
    IntPtr root = GetAncestor(h, 2);
    if (root == IntPtr.Zero) root = h;
    uint pid; GetWindowThreadProcessId(root, out pid);
    var t = new StringBuilder(256); GetWindowText(root, t, 256);
    var c = new StringBuilder(256); GetClassName(root, c, 256);
    return String.Format("({0},{1}) -> hwnd=0x{2:X} pid={3} class={4} title=\"{5}\"", x, y, root.ToInt64(), pid, c.ToString(), t.ToString());
  }
}
'@
[WA7]::At($X, $Y)
