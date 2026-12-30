param([string]$Action, [int]$TargetPid = 0, [string]$Arg = '', [string]$WinClass = '')
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$w32 = @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public class U32 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public struct RECT { public int L, T, R, B; }
  public static List<IntPtr> Wins(uint pid){ var r=new List<IntPtr>(); EnumWindows((h,l)=>{ uint p; GetWindowThreadProcessId(h,out p); if(p==pid) r.Add(h); return true; }, IntPtr.Zero); return r; }
  public static string Info(IntPtr h){ var t=new StringBuilder(256); GetWindowText(h,t,256); var c=new StringBuilder(256); GetClassName(h,c,256); RECT r; GetWindowRect(h,out r); return h+" vis="+IsWindowVisible(h)+" cls="+c+" title="+t+" rect="+r.L+","+r.T+","+r.R+","+r.B; }
  public static void Click(int x, int y){ SetCursorPos(x,y); System.Threading.Thread.Sleep(120); mouse_event(2,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(80); mouse_event(4,0,0,0,UIntPtr.Zero); }
}
'@
Add-Type $w32 -ErrorAction SilentlyContinue
if ($Action -eq 'list') {
  foreach ($h in [U32]::Wins([uint32]$TargetPid)) { $i = [U32]::Info($h); if ($i -match 'vis=True') { $i } }
  exit 0
}
if ($Action -eq 'show') {
  foreach ($h in [U32]::Wins([uint32]$TargetPid)) {
    $i = [U32]::Info($h)
    if ($i -match 'cls=#32770') { [U32]::ShowWindow($h, 9) | Out-Null; [U32]::SetForegroundWindow($h) | Out-Null; "shown $i" }
  }
  exit 0
}
if ($Action -eq 'btns') {
  foreach ($h in [U32]::Wins([uint32]$TargetPid)) {
    $i = [U32]::Info($h)
    if ($i -match 'cls=#32770') {
      "win: $i"
      try {
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
        $els = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        foreach ($e in $els) { if ($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) { "  btn=[$($e.Current.Name)] auto=[$($e.Current.AutomationId)] en=$($e.Current.IsEnabled) rect=$($e.Current.BoundingRectangle)" } }
      } catch { "uia err: $($_.Exception.Message)" }
    }
  }
  exit 0
}
if ($Action -eq 'click') {
  foreach ($h in [U32]::Wins([uint32]$TargetPid)) {
    $i = [U32]::Info($h)
    if ($i -match 'vis=True' -and $i -match 'cls=#32770') {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
      $els = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      foreach ($e in $els) {
        if ($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $e.Current.Name -match $Arg -and $e.Current.IsEnabled) {
          try { $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); "invoked [$($e.Current.Name)]" } catch { "invoke failed: $($_.Exception.Message)" }
          exit 0
        }
      }
    }
  }
  "button [$Arg] not found"; exit 1
}
if ($Action -eq 'rect') {
  foreach ($h in [U32]::Wins([uint32]$TargetPid)) { $i=[U32]::Info($h); if($i -match 'cls=#32770'){ $i } }
}