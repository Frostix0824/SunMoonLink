param([int]$Vk = 0x41)
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class C11Key {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Tap(byte vk){
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    Thread.Sleep(60);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
}
"@
[C11Key]::Tap([byte]$Vk)
Write-Output "key-tap vk=$Vk"
