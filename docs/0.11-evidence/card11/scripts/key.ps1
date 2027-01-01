param([Parameter(Position=0, Mandatory=$true)][string]$Op, [Parameter(Position=1)][string]$Arg = '')
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SmlKey {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void K(byte vk, bool up){
    byte sc = (byte)MapVirtualKey(vk, 0);
    keybd_event(vk, sc, up ? 2u : 0u, UIntPtr.Zero);
  }
  public static void Combo(int[] vks){
    foreach (var v in vks) K((byte)v, false);
    System.Threading.Thread.Sleep(60);
    for (int i = vks.Length - 1; i >= 0; i--) K((byte)vks[i], true);
  }
}
'@
try { [SmlKey]::SetProcessDPIAware() | Out-Null } catch {}
switch ($Op) {
  'fg' { Write-Output ("0x{0:X}" -f [int64][SmlKey]::GetForegroundWindow()) }
  'ctrl-alt-f' { [SmlKey]::Combo(@(0x11, 0x12, 0x46)); Write-Output 'sent Ctrl+Alt+F' }
  'esc' { [SmlKey]::Combo(@(0x1B)); Write-Output 'sent Esc' }
  'ctrl-alt-enter' { [SmlKey]::Combo(@(0x11, 0x12, 0x0D)); Write-Output 'sent Ctrl+Alt+Enter' }
  default { Write-Output "unknown op $Op" }
}

