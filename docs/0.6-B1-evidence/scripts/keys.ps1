# 0.6-B1 evidence: real OS-level key injection (keybd_event, same OS path as SendInput).
# Usage: keys.ps1 -AltTab | -Win | -Combo "Ctrl+Alt+Shift+Z" | -Key ESC | -Vk 0x5B [-HoldMs 60]
param(
  [switch]$AltTab,
  [switch]$Win,
  [string]$Combo = '',
  [string]$Key = '',
  [int]$Vk = 0,
  [int]$HoldMs = 60
)
$ErrorActionPreference = 'Stop'
if (-not ('W32K06B' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class W32K06B {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
  public static void Key(byte vk, bool up) { keybd_event(vk, 0, up ? 2u : 0u, UIntPtr.Zero); }
}
'@
}
function Down([byte]$k) { [W32K06B]::Key($k, $false) }
function Up([byte]$k)   { [W32K06B]::Key($k, $true) }
if ($AltTab) {
  Down(0x12); Start-Sleep -Milliseconds 40
  Down(0x09); Start-Sleep -Milliseconds $HoldMs
  Up(0x09); Start-Sleep -Milliseconds 40
  Up(0x12)
} elseif ($Win) {
  Down(0x5B); Start-Sleep -Milliseconds $HoldMs
  Up(0x5B)
} elseif ($Key -eq 'ESC') {
  Down(0x1B); Start-Sleep -Milliseconds $HoldMs; Up(0x1B)
} elseif ($Key -eq 'TAB') {
  Down(0x09); Start-Sleep -Milliseconds $HoldMs; Up(0x09)
} elseif ($Combo) {
  $parts = $Combo -split '\+'
  $map = @{ CTRL=0x11; ALT=0x12; SHIFT=0x10; Z=0x5A; Q=0x51; WIN=0x5B; R=0x52; F4=0x73 }
  $seq = @()
  foreach ($p in $parts) {
    $u = $p.Trim().ToUpper()
    if (-not $map.ContainsKey($u)) { throw "unknown combo part: $p" }
    $seq += [byte]$map[$u]
  }
  foreach ($k in $seq) { Down($k); Start-Sleep -Milliseconds 25 }
  Start-Sleep -Milliseconds $HoldMs
  for ($i = $seq.Count - 1; $i -ge 0; $i--) { Up($seq[$i]); Start-Sleep -Milliseconds 25 }
} elseif ($Vk -ne 0) {
  Down([byte]$Vk); Start-Sleep -Milliseconds $HoldMs; Up([byte]$Vk)
}
"done at $([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'))"