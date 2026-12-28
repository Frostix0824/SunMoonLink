# 0.6.3-A3 evidence: send a real keyboard combo (with scan codes) for hotkey acceptance f.
# Supports: F1..F24, letters A-Z, digits 0-9, ENTER, SPACE, CAPSLOCK, BACKQUOTE, NUMPAD0..9, NUMPADENTER,
# plus modifiers CTRL / ALT / SHIFT / WIN.
# Usage: powershell -File send_key_a3.ps1 -Keys 'F12' | 'NUMPAD5' | 'CTRL+SHIFT+F5' | 'SPACE' | 'CAPSLOCK'
param([Parameter(Mandatory=$true)][string]$Keys = 'F9')
$ErrorActionPreference = 'Stop'
if (-not ('KbdA3' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class KbdA3 {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  public static void Down(byte vk, byte scan, bool ext){ keybd_event(vk, scan, ext ? 1u : 0u, UIntPtr.Zero); }
  public static void Up(byte vk, byte scan, bool ext){ keybd_event(vk, scan, (ext ? 1u : 0u) | 2u, UIntPtr.Zero); }
  static void VkOf(string k, out byte vk, out bool ext) {
    ext = false;
    string s = k.ToUpperInvariant();
    if (s.Length == 1) {
      char c = s[0];
      if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) { vk = (byte)c; return; }
    }
    if (s.Length >= 2 && s[0] == 'F') {
      int n; if (int.TryParse(s.Substring(1), out n) && n >= 1 && n <= 24) { vk = (byte)(0x70 + n - 1); return; }
    }
    switch (s) {
      case "ENTER": vk = 0x0D; return;
      case "SPACE": vk = 0x20; return;
      case "CAPSLOCK": vk = 0x14; return;
      case "BACKQUOTE": vk = 0xC0; return;
      case "ESC": case "ESCAPE": vk = 0x1B; return;
      case "TAB": vk = 0x09; return;
      case "DELETE": vk = 0x2E; ext = true; return;
      case "BACKSPACE": vk = 0x08; return;
      case "NUMPADENTER": vk = 0x0D; ext = true; return;
      case "NUMPAD0": vk = 0x60; return;
      case "NUMPAD1": vk = 0x61; return;
      case "NUMPAD2": vk = 0x62; return;
      case "NUMPAD3": vk = 0x63; return;
      case "NUMPAD4": vk = 0x64; return;
      case "NUMPAD5": vk = 0x65; return;
      case "NUMPAD6": vk = 0x66; return;
      case "NUMPAD7": vk = 0x67; return;
      case "NUMPAD8": vk = 0x68; return;
      case "NUMPAD9": vk = 0x69; return;
    }
    vk = 0;
  }
  public static string Send(string combo){
    string[] p = combo.ToUpperInvariant().Split('+');
    var mods = new System.Collections.Generic.List<byte>();
    foreach (var s0 in p) {
      var s = s0.Trim();
      if (s == "CTRL" || s == "CONTROL") mods.Add(0x11);
      else if (s == "ALT") mods.Add(0x12);
      else if (s == "SHIFT") mods.Add(0x10);
      else if (s == "WIN") mods.Add(0x5B);
    }
    byte vk; bool ext; VkOf(p[p.Length - 1].Trim(), out vk, out ext);
    if (vk == 0) throw new Exception("unknown key: " + p[p.Length - 1]);
    byte scan = (byte)MapVirtualKey(vk, 0);
    for (int i = 0; i < mods.Count; i++) {
      Down((byte)mods[i], (byte)MapVirtualKey((uint)mods[i], 0), false);
      System.Threading.Thread.Sleep(45);
    }
    Down(vk, scan, ext); System.Threading.Thread.Sleep(70);
    Up(vk, scan, ext); System.Threading.Thread.Sleep(45);
    for (int i = mods.Count - 1; i >= 0; i--) {
      Up((byte)mods[i], (byte)MapVirtualKey((uint)mods[i], 0), false);
      System.Threading.Thread.Sleep(35);
    }
    return "sent " + combo;
  }
}
'@
}
[KbdA3]::Send($Keys)