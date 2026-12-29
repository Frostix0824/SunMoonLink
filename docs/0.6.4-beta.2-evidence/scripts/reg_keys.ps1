# 0.6.4-A evidence: special-key / repeat regression input via real keybd_event (scan codes included).
param([Parameter(Mandatory=$true)][string]$Action = 'alt_tab')
$ErrorActionPreference = 'Stop'
if (-not ('RegKeys064A' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;using System.Threading;
public class RegKeys064A {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  public static void Down(byte vk, bool ext=false){ byte sc=(byte)MapVirtualKey(vk,0); keybd_event(vk, sc, ext?1u:0u, UIntPtr.Zero); }
  public static void Up(byte vk, bool ext=false){ byte sc=(byte)MapVirtualKey(vk,0); keybd_event(vk, sc, (ext?1u:0u)|2u, UIntPtr.Zero); }
  public static void Tap(byte vk, bool ext=false){ Down(vk,ext); Thread.Sleep(55); Up(vk,ext); Thread.Sleep(55); }
  public static string Run(string action){
    if(action=="alt_tab"){ Down(0x12); Thread.Sleep(70); Down(0x09); Thread.Sleep(70); Up(0x09); Thread.Sleep(70); Up(0x12); return "alt_tab sent"; }
    if(action=="win"){ Down(0x5B); Thread.Sleep(80); Up(0x5B); return "win sent"; }
    if(action=="alt_f4"){ Down(0x12); Thread.Sleep(70); Down(0x73); Thread.Sleep(70); Up(0x73); Thread.Sleep(70); Up(0x12); return "alt_f4 sent"; }
    if(action=="numpad_enter"){ keybd_event(0x0D, 0x1C, 1u, UIntPtr.Zero); Thread.Sleep(70); keybd_event(0x0D, 0x1C, 3u, UIntPtr.Zero); return "numpad_enter sent"; }
    if(action=="f1_f24"){ for(byte vk=0x70; vk<=0x87; vk++){ Tap(vk); } return "F1-F24 sent"; }
    if(action=="combo4"){ Down(0x11); Thread.Sleep(50); Down(0x12); Thread.Sleep(50); Down(0x10); Thread.Sleep(50); Down(0x0D); Thread.Sleep(80); Up(0x0D); Thread.Sleep(50); Up(0x10); Thread.Sleep(50); Up(0x12); Thread.Sleep(50); Up(0x11); return "ctrl+alt+shift+enter sent"; }
    if(action=="hold_letter"){ Down(0x52); Thread.Sleep(1300); Up(0x52); return "held R 1300ms"; }
    throw new Exception("unknown action " + action);
  }
}
'@
}
[RegKeys064A]::Run($Action)