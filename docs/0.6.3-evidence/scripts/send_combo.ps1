param([Parameter(Mandatory=$true)][string]$Keys = 'CTRL+ALT+ENTER')
$ErrorActionPreference = 'Stop'
if (-not ('KbdEv' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class KbdEv {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Down(byte vk){ keybd_event(vk, 0, 0u, UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk, 0, 2u, UIntPtr.Zero); }
  public static string Send(string combo){
    string[] p = combo.ToUpper().Split('+');
    byte[] mods = new byte[p.Length-1];
    int mi = 0; string key = p[p.Length-1];
    foreach (var s in p) {
      if (s == "CTRL") { mods[mi++] = 0x11; }
      else if (s == "ALT") { mods[mi++] = 0x12; }
      else if (s == "SHIFT") { mods[mi++] = 0x10; }
    }
    byte vk = 0;
    if (key == "ENTER") vk = 0x0D; else if (key == "ESC" || key == "ESCAPE") vk = 0x1B;
    else if (key == "Z") vk = 0x5A; else if (key == "Q") vk = 0x51; else if (key == "F") vk = 0x46;
    else if (key == "TAB") vk = 0x09; else if (key == "SPACE") vk = 0x20;
    else if (key.Length == 1) vk = (byte)key[0];
    for (int i = 0; i < mi; i++) { Down(mods[i]); System.Threading.Thread.Sleep(45); }
    Down(vk); System.Threading.Thread.Sleep(70);
    Up(vk); System.Threading.Thread.Sleep(45);
    for (int i = mi - 1; i >= 0; i--) { Up(mods[i]); System.Threading.Thread.Sleep(35); }
    return "sent " + combo;
  }
}
'@
}
[KbdEv]::Send($Keys)