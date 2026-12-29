# 0.6.4-E post-fix input helper: type ASCII chars via real keybd_event with scan codes (for host keyreach test).
param([Parameter(Mandatory=$true)][string]$Text)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064Type {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern short VkKeyScanA(byte ch);
  public static void Type(string s){
    foreach(char ch in s){
      short r = VkKeyScanA((byte)ch); byte vk=(byte)(r & 0xFF); bool shift=(r & 0x100)!=0;
      if(shift){ keybd_event(0x10,(byte)MapVirtualKey(0x10,0),0,UIntPtr.Zero); Thread.Sleep(30); }
      keybd_event(vk,(byte)MapVirtualKey(vk,0),0,UIntPtr.Zero); Thread.Sleep(45);
      keybd_event(vk,(byte)MapVirtualKey(vk,0),2,UIntPtr.Zero); Thread.Sleep(35);
      if(shift){ keybd_event(0x10,(byte)MapVirtualKey(0x10,0),2,UIntPtr.Zero); Thread.Sleep(30); }
    }
  }
}
"@
[E064Type]::Type($Text); "typed $Text"
