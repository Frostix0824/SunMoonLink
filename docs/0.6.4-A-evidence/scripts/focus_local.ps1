param([int]$X = 1450, [int]$Y = 720, [switch]$Click)
$ErrorActionPreference = 'Stop'
if (-not ('ActW32' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class ActW32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  public static string Focus(IntPtr h) {
    uint pid = 0; uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint me = GetCurrentThreadId();
    AttachThreadInput(me, fgThread, true);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    bool ok = SetForegroundWindow(h);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    AttachThreadInput(me, fgThread, false);
    return "ok=" + ok + " fg=0x" + GetForegroundWindow().ToInt64().ToString("X") + " want=0x" + h.ToInt64().ToString("X");
  }
  public static void MoveTo(int x, int y) {
    SetCursorPos(x - 2, y - 2);
    for (int i = 0; i < 4; i++) { mouse_event(0x0001, 1, 1, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(15); }
    SetCursorPos(x, y);
  }
  public static void Click(uint down, uint up) {
    mouse_event(down, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(40);
    mouse_event(up, 0, 0, 0, UIntPtr.Zero);
  }
}
'@
}
$p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { throw 'electron main window not found' }
[ActW32]::Focus($p.MainWindowHandle)
Start-Sleep -Milliseconds 300
[ActW32]::MoveTo($X, $Y)
if ($Click) {
  [ActW32]::Click(0x0002, 0x0004)
}
Start-Sleep -Milliseconds 200
Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 | ForEach-Object { [ActW32]::Focus($_.MainWindowHandle) } | Out-Null