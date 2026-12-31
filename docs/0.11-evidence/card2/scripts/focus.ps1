param([Parameter(Mandatory=$true)][string]$HwndHex)
$ErrorActionPreference = 'Stop'
$code = @'
using System; using System.Runtime.InteropServices;
public class FF {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int X, int Y, int cx, int cy, uint flags);
  public static bool Force(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint pid; uint fgT = GetWindowThreadProcessId(fg, out pid);
    uint me = GetCurrentThreadId();
    AttachThreadInput(me, fgT, true);
    ShowWindow(h, 5);
    BringWindowToTop(h);
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
    SetForegroundWindow(h);
    SetFocus(h);
    AttachThreadInput(me, fgT, false);
    return GetForegroundWindow() == h;
  }
}
'@
if (-not ('FF' -as [type])) { Add-Type -TypeDefinition $code }
$h = [IntPtr]([Convert]::ToInt64($HwndHex, 16))
$ok = [FF]::Force($h)
Start-Sleep -Milliseconds 300
$fg = [FF]::GetForegroundWindow()
"force=$ok fg=$('0x' + $fg.ToInt64().ToString('X')) target=$HwndHex"
