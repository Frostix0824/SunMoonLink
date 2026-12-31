# 0.10 卡8 取证：真实键盘组合键注入（keybd_event，与物理键盘同路径）
# 用法： .\hotkey.ps1 -Keys 'Ctrl+Alt+Enter'
param([Parameter(Mandatory=$true)][string]$Keys)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public class HK8 {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Down(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); }
  public static void Up(byte vk) { keybd_event(vk, 0, 2, UIntPtr.Zero); }
}
'@
$map = @{ 'Ctrl' = 0x11; 'Alt' = 0x12; 'Shift' = 0x10; 'Enter' = 0x0D; 'Esc' = 0x1B; 'Tab' = 0x09 }
$parts = $Keys -split '\+'
$vks = @(); foreach ($p in $parts) { $k = $p.Trim(); if ($map.ContainsKey($k)) { $vks += [byte]$map[$k] } elseif ($k.Length -eq 1) { $vks += [byte][char]::ToUpper($k) } else { throw "unknown key $k" } }
foreach ($v in $vks) { [HK8]::Down($v); Start-Sleep -Milliseconds 30 }
Start-Sleep -Milliseconds 60
[array]::Reverse($vks)
foreach ($v in $vks) { [HK8]::Up($v); Start-Sleep -Milliseconds 30 }
"hotkey sent: $Keys"
