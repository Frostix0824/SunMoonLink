# 0.6.3-A2 evidence: send a real keyboard combo via keybd_event WITH proper scan codes
# (so Chromium fills KeyboardEvent.code, which the shortcut recorder's keyName() reads).
# Supports single F-keys (e.g. F9) and CTRL/ALT/SHIFT/WIN combos.
# Usage: powershell -File send_keys.ps1 -Keys 'F9' | -Keys 'CTRL+ALT+V' | -Keys 'CTRL+ALT+G' | -Keys 'CTRL+ALT+SHIFT+Q'
param([Parameter(Mandatory=$true)][string]$Keys = 'F9')
$ErrorActionPreference = 'Stop'
if (-not ('KbdEv3' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class KbdEv3 {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  public static void Down(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk, 0), 0u, UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk, 0), 2u, UIntPtr.Zero); }
  static byte Vk(string k){
    if (k.Length == 1) { char c = k[0]; if (c >= 'A' && c <= 'Z') return (byte)c; if (c >= '0' && c <= '9') return (byte)c; }
    if (k.Length >= 2 && k[0] == 'F') { int n; if (int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 24) return (byte)(0x70 + n - 1); }
    if (k == "ENTER") return 0x0D; if (k == "ESC" || k == "ESCAPE") return 0x1B; if (k == "SPACE") return 0x20;
    if (k == "TAB") return 0x09; if (k == "DELETE" || k == "DEL") return 0x2E; if (k == "BACKSPACE") return 0x08;
    return 0;
  }
  public static string Send(string combo){
    string[] p = combo.ToUpper().Split('+');
    var mods = new System.Collections.Generic.List<byte>();
    foreach (var s in p) {
      if (s == "CTRL" || s == "CONTROL") mods.Add(0x11);
      else if (s == "ALT") mods.Add(0x12);
      else if (s == "SHIFT") mods.Add(0x10);
      else if (s == "WIN") mods.Add(0x5B);
    }
    byte vk = Vk(p[p.Length-1]);
    if (vk == 0) throw new Exception("unknown key: " + p[p.Length-1]);
    for (int i = 0; i < mods.Count; i++) { Down(mods[i]); System.Threading.Thread.Sleep(45); }
    Down(vk); System.Threading.Thread.Sleep(70);
    Up(vk); System.Threading.Thread.Sleep(45);
    for (int i = mods.Count - 1; i >= 0; i--) { Up(mods[i]); System.Threading.Thread.Sleep(35); }
    return "sent " + combo;
  }
}
'@
}
[KbdEv3]::Send($Keys)