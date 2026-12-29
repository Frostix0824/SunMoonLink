# 0.6.4-E post-fix input helper: long-press hotkey (hold combo for N ms) + plain key tap.
param([Parameter(Mandatory=$true)][string]$Mode='hold_hotkey', [int]$HoldMs=1200)
$ErrorActionPreference='Stop'
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064Hot {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  public static void Down(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk,0), 0u, UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk,0), 2u, UIntPtr.Zero); }
  public static void HoldRel(int ms){
    Down(0x11); Thread.Sleep(45); Down(0x12); Thread.Sleep(45); Down(0x0D);
    Thread.Sleep(ms); // auto-repeat keydowns for Enter while held
    Up(0x0D); Thread.Sleep(45); Up(0x12); Thread.Sleep(35); Up(0x11);
  }
  public static void Tap(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk,0), 0u, UIntPtr.Zero); Thread.Sleep(60); keybd_event(vk, (byte)MapVirtualKey(vk,0), 2u, UIntPtr.Zero); Thread.Sleep(60); }
}
"@
if($Mode -eq 'hold_rel'){ [E064Hot]::HoldRel($HoldMs); 'held Ctrl+Alt+Enter ' + $HoldMs + 'ms' }
elseif($Mode -eq 'tap_enter'){ [E064Hot]::Tap(0x0D); 'tapped Enter' }
elseif($Mode -eq 'tap_f13'){ [E064Hot]::Tap(0x7C); 'tapped F13' }
else { throw "unknown mode $Mode" }
