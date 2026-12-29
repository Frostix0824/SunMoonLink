# 0.6.3-A evidence: bring another application's main window to the foreground (to prove the global hotkey works when the app window is not focused).
param([Parameter(Mandatory=$true)][string]$Proc = 'notepad')
$ErrorActionPreference = 'Stop'
if (-not ('BringAny63' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class BringAny63 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool att);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr ex);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  public static string Go(IntPtr h) {
    ShowWindow(h, 9);
    uint pid; uint fgT = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint me = GetCurrentThreadId();
    AttachThreadInput(me, fgT, true);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    BringWindowToTop(h);
    bool ok = SetForegroundWindow(h);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    AttachThreadInput(me, fgT, false);
    uint p2; GetWindowThreadProcessId(GetForegroundWindow(), out p2);
    return "ok=" + ok + " fg=0x" + GetForegroundWindow().ToInt64().ToString("X") + " fgPid=" + p2;
  }
}
'@
}
$p = Get-Process $Proc -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { throw "no window for process $Proc" }
Write-Output ("target=" + $p.ProcessName + " pid=" + $p.Id + " " + [BringAny63]::Go($p.MainWindowHandle))