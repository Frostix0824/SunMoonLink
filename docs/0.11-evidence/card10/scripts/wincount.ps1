param([switch]$All)
# 统计顶层窗口：可见顶层窗总数 / electron 进程的可见顶层窗（任务栏按钮候选：无 owner、非 TOOLWINDOW、有标题）
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class WC {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextLengthW(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern long GetWindowLongPtrW(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public struct RECT { public int L,T,R,B; }
  public class Row { public long Hwnd; public uint Pid; public string Title; public string Cls; public long Ex; public long Owner; public string RectStr; public bool Electron; }
  public static List<Row> List(HashSet<uint> epids) {
    var res = new List<Row>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int n = GetWindowTextLengthW(h); if (n <= 0) return true;
      var sb = new StringBuilder(512); GetWindowTextW(h, sb, sb.Capacity);
      var cb = new StringBuilder(256); GetClassNameW(h, cb, cb.Capacity);
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      res.Add(new Row { Hwnd = (long)h, Pid = pid, Title = sb.ToString(), Cls = cb.ToString(), Ex = GetWindowLongPtrW(h, -20), Owner = (long)GetWindow(h, 4), RectStr = (r.L.ToString() + "," + r.T.ToString() + "," + r.R.ToString() + "," + r.B.ToString()), Electron = epids.Contains(pid) });
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
'@
$epids = New-Object 'System.Collections.Generic.HashSet[uint32]'
Get-Process electron -ErrorAction SilentlyContinue | ForEach-Object { [void]$epids.Add([uint32]$_.Id) }
$rows = [WC]::List($epids)
$el = @($rows | Where-Object { $_.Electron })
$tb = @($el | Where-Object { $_.Owner -eq 0 -and (($_.Ex -band 0x80) -eq 0) -and (($_.Ex -band 0x8000000) -eq 0) })
"electron pids: " + (($epids | Sort-Object) -join ',') + " count=" + $epids.Count
"visible top-level titled windows (all processes): " + $rows.Count
"electron visible titled top-level windows: " + $el.Count
foreach($r in $el){ $t = if(($r.Ex -band 0x80) -ne 0){'TOOLWIN'}else{''}; $na = if(($r.Ex -band 0x8000000) -ne 0){'NOACTIVATE'}else{''}; "  hwnd=0x" + $r.Hwnd.ToString('X') + " pid=" + $r.Pid + " owner=0x" + $r.Owner.ToString('X') + " ex=0x" + $r.Ex.ToString('X') + " " + $t + " " + $na + " class=" + $r.Cls + " title=[" + $r.Title + "] rect=" + $r.RectStr }
"taskbar-button candidates (visible, unowned, not TOOLWINDOW, not NOACTIVATE, titled, electron): " + $tb.Count
foreach($r in $tb){ "  TB hwnd=0x" + $r.Hwnd.ToString('X') + " pid=" + $r.Pid + " ex=0x" + $r.Ex.ToString('X') + " title=[" + $r.Title + "] rect=" + $r.RectStr }
if($All){ "--- all visible titled windows:"; foreach($r in ($rows | Sort-Object Pid)){ "  hwnd=0x" + $r.Hwnd.ToString('X') + " pid=" + $r.Pid + " el=" + $r.Electron + " title=[" + $r.Title + "] rect=" + $r.RectStr } }

