# 0.6.3-A2.5 evidence: press a single physical modifier key via keybd_event (with proper scan/extended flags)
# Usage: powershell -File send_modkey.ps1 -Key LCTRL | RCTRL | LALT | RALT | LSHIFT | RSHIFT | LWIN | RWIN
param([Parameter(Mandatory=$true)][string]$Key = 'LCTRL')
$ErrorActionPreference = 'Stop'
if (-not ('KbdMod' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class KbdMod {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Press(string name) {
    byte vk, scan; bool ext = false;
    switch (name.ToUpper()) {
      case "LCTRL": vk = 0xA2; scan = 0x1D; break;
      case "RCTRL": vk = 0xA3; scan = 0x1D; ext = true; break;
      case "LALT": vk = 0xA4; scan = 0x38; break;
      case "RALT": vk = 0xA5; scan = 0x38; ext = true; break;
      case "LSHIFT": vk = 0xA0; scan = 0x2A; break;
      case "RSHIFT": vk = 0xA1; scan = 0x36; break;
      case "LWIN": vk = 0x5B; scan = 0x5B; ext = true; break;
      case "RWIN": vk = 0x5C; scan = 0x5C; ext = true; break;
      default: throw new Exception("unknown modifier: " + name);
    }
    uint f = ext ? 1u : 0u;
    keybd_event(vk, scan, f, UIntPtr.Zero);
    System.Threading.Thread.Sleep(70);
    keybd_event(vk, scan, f | 2u, UIntPtr.Zero);
  }
}
'@
}
[KbdMod]::Press($Key)
"sent $Key"