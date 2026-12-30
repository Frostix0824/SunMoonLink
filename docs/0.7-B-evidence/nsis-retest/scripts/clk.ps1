param([int]$TargetPid=0,[string]$Arg='',[switch]$ListOnly,[switch]$Mouse)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$src = @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public class Btn32 {
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
 public static string Dump(uint pid){
  var sb=new StringBuilder();
  EnumWindows((top,l)=>{
    uint p; GetWindowThreadProcessId(top,out p);
    if(p!=pid || !IsWindowVisible(top)) return true;
    var cls=new StringBuilder(64); GetClassName(top,cls,64); if(cls.ToString()!="#32770") return true;
    var title=new StringBuilder(256); GetWindowText(top,title,256);
    sb.Append("WIN ["+title+"] h="+top+"\n");
    EnumChildWindows(top,(h,l2)=>{
      var t=new StringBuilder(1024); GetWindowText(h,t,1024); var c=new StringBuilder(64); GetClassName(h,c,64);
      if(t.Length>0) sb.Append("  "+c+" ["+t+"] h="+h+"\n");
      return true;
    }, IntPtr.Zero);
    return true;
  }, IntPtr.Zero);
  return sb.ToString();
 }
 public static List<IntPtr> Buttons(uint pid){
  var list=new List<IntPtr>();
  EnumWindows((top,l)=>{
    uint p; GetWindowThreadProcessId(top,out p);
    if(p!=pid || !IsWindowVisible(top)) return true;
    var cls=new StringBuilder(64); GetClassName(top,cls,64);
    if(cls.ToString()!="#32770") return true;
    EnumChildWindows(top,(h,l2)=>{
      var c=new StringBuilder(64); GetClassName(h,c,64);
      if(c.ToString()=="Button") list.Add(h);
      return true;
    }, IntPtr.Zero);
    return true;
  }, IntPtr.Zero);
  return list;
 }
 public static string Name(IntPtr h){ var t=new StringBuilder(256); GetWindowText(h,t,256); return t.ToString(); }
 public static void BmClick(IntPtr h){ SendMessage(h,0x00F5,IntPtr.Zero,IntPtr.Zero); }
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
 public struct RECT { public int L,T,R,B; }
 public static string MouseClick(IntPtr h){
  IntPtr top=h; while(true){ IntPtr p=GetParent(top); if(p==IntPtr.Zero) break; top=p; }
  ShowWindow(top,9); SetForegroundWindow(top); System.Threading.Thread.Sleep(200);
  RECT r; GetWindowRect(h,out r); int x=(r.L+r.R)/2, y=(r.T+r.B)/2;
  SetCursorPos(x,y); System.Threading.Thread.Sleep(150);
  mouse_event(2,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(100); mouse_event(4,0,0,0,UIntPtr.Zero);
  return "mouse "+x+","+y;
 }
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
}
'@
Add-Type -TypeDefinition $src -ErrorAction Stop
if($ListOnly -or $Arg -eq '--dump'){ [Btn32]::Dump([uint32]$TargetPid); exit 0 }
foreach($h in [Btn32]::Buttons([uint32]$TargetPid)){
  $n=[Btn32]::Name($h)
  if($n -match $Arg){
    try {
      $ae=[System.Windows.Automation.AutomationElement]::FromHandle($h)
      $ae.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      "invoke [$n] hwnd=$h"; exit 0
    } catch {
      $m=[Btn32]::MouseClick($h)
      "mouseclick [$n] hwnd=$h $m"; exit 0
    }
  }
}
"no button matching [$Arg]"; exit 1