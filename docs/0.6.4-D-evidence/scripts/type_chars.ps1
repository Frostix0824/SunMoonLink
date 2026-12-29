# 0.6.4-D evidence: type literal ASCII letters/digits via real keybd_event (scan codes included).
# Usage: powershell -NoProfile -File type_chars.ps1 -Text "q1w2e3r4"
param([Parameter(Mandatory=$true)][string]$Text = 'q1w2e3r4')
$ErrorActionPreference = 'Stop'
if (-not ('TypeChars064D' -as [type])) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class TypeChars064D {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static void Down(byte vk){ byte sc=(byte)MapVirtualKey(vk,0); keybd_event(vk, sc, 0u, UIntPtr.Zero); }
  public static void Up(byte vk){ byte sc=(byte)MapVirtualKey(vk,0); keybd_event(vk, sc, 2u, UIntPtr.Zero); }
  public static string Run(string s){
    foreach(char c in s){
      byte vk;
      if(c>='a'&&c<='z') vk=(byte)(c-32);
      else if(c>='A'&&c<='Z') vk=(byte)c;
      else if(c>='0'&&c<='9') vk=(byte)c;
      else throw new Exception("unsupported char " + c);
      Down(vk); Thread.Sleep(55); Up(vk); Thread.Sleep(55);
    }
    uint pid=0; IntPtr fg=GetForegroundWindow(); GetWindowThreadProcessId(fg, out pid);
    return "typed=" + s + " fgPid=" + pid;
  }
}
'@
}
[TypeChars064D]::Run($Text)