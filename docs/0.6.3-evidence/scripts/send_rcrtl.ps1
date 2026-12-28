# 0.6.3-A2.5 evidence: press the physical RIGHT Ctrl key (extended scan code) via keybd_event
$ErrorActionPreference = 'Stop'
if (-not ('KbdRc' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class KbdRc {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Press() {
    keybd_event(0xA3, 0x1D, 1u, UIntPtr.Zero);            // VK_RCONTROL + KEYEVENTF_EXTENDEDKEY
    System.Threading.Thread.Sleep(70);
    keybd_event(0xA3, 0x1D, 3u, UIntPtr.Zero);            // keyup | extended
  }
}
'@
}
[KbdRc]::Press()
"sent RCTRL"