# 0.10 卡6 取证：列出本进程组 Electron 可见窗口的 Win32 实际矩形（GetWindowRect）
# 用法： & .\winrects.ps1
$sig=@'
using System; using System.Runtime.InteropServices; using System.Text;
public class C6Win {
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [StructLayout(LayoutKind.Sequential)] public struct RECT{public int L,T,R,B;}
 public static string List(uint[] pids){
  var sb=new StringBuilder();
  EnumWindows((h,l)=>{ uint p; GetWindowThreadProcessId(h,out p); if(Array.IndexOf(pids,p)>=0 && IsWindowVisible(h)){ var t=new StringBuilder(256); GetWindowText(h,t,256); RECT r; GetWindowRect(h,out r); string s=t.ToString(); if(s.StartsWith("SunMoonLink")) sb.AppendLine(s+" "+r.L+","+r.T+","+r.R+","+r.B+" "+(r.R-r.L)+"x"+(r.B-r.T)); } return true; }, IntPtr.Zero);
  return sb.ToString();
 }
}
'@
if(-not ('C6Win' -as [type])){ Add-Type -TypeDefinition $sig }
$pids=(Get-Process electron -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
[C6Win]::List($pids)
