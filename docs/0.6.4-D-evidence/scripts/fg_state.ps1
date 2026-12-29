# 0.6.4-D evidence: print foreground window class / pid / process and cursor position.
Add-Type @'
using System;using System.Runtime.InteropServices;using System.Text;
public class FgState064D {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  public static string Go(){
    IntPtr h=GetForegroundWindow(); RECT r; GetWindowRect(h, out r); POINT p; GetCursorPos(out p);
    uint pid; GetWindowThreadProcessId(h, out pid);
    StringBuilder sb=new StringBuilder(128); GetClassName(h, sb, 128);
    string pn=""; try { pn=System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch {}
    return "fg=0x"+h.ToInt64().ToString("X")+" pid="+pid+" proc="+pn+" class="+sb+" rect="+r.L+","+r.T+".."+r.R+","+r.B+" cursor="+p.X+","+p.Y;
  }
}
'@
[FgState064D]::Go()