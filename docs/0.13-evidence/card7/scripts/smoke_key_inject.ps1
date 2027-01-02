param([Parameter(Mandatory=$true)][string]$Spec, [int]$HoldMs = 90, [int]$GapMs = 45, [switch]$Focus)
# 0.13 卡7 冒烟：SendInput 键盘注入（用法同卡6 key.ps1），-Focus 先激活 SunMoonLink 主窗
$ErrorActionPreference = 'Stop'
if ($Focus) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SmlFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
  $p = Get-Process SunMoonLink -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($p) { [SmlFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [SmlFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; "focused pid=$($p.Id)"; Start-Sleep -Milliseconds 350 }
}
if (-not ('SmlKeyInj' -as [type])) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SmlKeyInj {
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit, Size=40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p, int cb);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  public static uint Down(ushort vk) {
    var a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; a[0].ki.wScan = (ushort)MapVirtualKey(vk, 0); a[0].ki.dwFlags = 0;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint Up(ushort vk) {
    var a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; a[0].ki.wScan = (ushort)MapVirtualKey(vk, 0); a[0].ki.dwFlags = 2;
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
}
"@
}
$map = @{ 'ctrl'=0x11; 'alt'=0x12; 'shift'=0x10; 'win'=0x5B; 'enter'=0x0D; 'tab'=0x09; 'esc'=0x1B; 'space'=0x20; 'p'=0x50; 'q'=0x51; 'f'=0x46; 'v'=0x56; 'w'=0x57; 'a'=0x41; 's'=0x53; 'd'=0x44; 'z'=0x5A; 'x'=0x58; 'e'=0x45; 'r'=0x52 }
$parts = $Spec.ToLower().Split('+') | ForEach-Object { $_.Trim() }
$vks = @()
foreach ($p in $parts) { if ($map.ContainsKey($p)) { $vks += [uint16]$map[$p] } else { throw "unknown key $p" } }
$sent = 0
foreach ($vk in $vks) { $sent += [int][SmlKeyInj]::Down($vk); Start-Sleep -Milliseconds $GapMs }
Start-Sleep -Milliseconds $HoldMs
[array]::Reverse($vks)
foreach ($vk in $vks) { $sent += [int][SmlKeyInj]::Up($vk); Start-Sleep -Milliseconds $GapMs }
"sent=$sent spec=$Spec"
