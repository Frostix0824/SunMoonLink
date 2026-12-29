# 0.6.4-E post-fix input helper: real left click at screen coordinates (for Smart unknown fullscreen click entry).
param([Parameter(Mandatory=$true)][int]$X,[Parameter(Mandatory=$true)][int]$Y)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064Click {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  public static void Click(int x,int y){ SetCursorPos(x,y); Thread.Sleep(80); mouse_event(2,0,0,0,UIntPtr.Zero); Thread.Sleep(60); mouse_event(4,0,0,0,UIntPtr.Zero); }
}
"@
[E064Click]::Click($X,$Y); "clicked $X,$Y"
