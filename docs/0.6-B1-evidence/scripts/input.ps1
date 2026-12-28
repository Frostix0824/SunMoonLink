# 0.6-A evidence: real device-like mouse input (mouse_event / keybd_event, same OS path as SendInput).
#   -MoveTo X Y          absolute move (primary-screen pixels), stepped so the page sees pointer moves
#   -Click               left down/up after the move
#   -Rel dx dy [-N n]    n relative moves of (dx,dy) (for locked/relative mode)
#   -Key ESC             send Escape (unlock)
param(
  [int[]]$MoveTo = @(),
  [switch]$Click,
  [int]$Dx = 0,[int]$Dy = 0,
  [int]$N = 1,
  [string]$Key = ''
)
$ErrorActionPreference = 'Stop'
if (-not ('W32M06' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class W32M06 {
  [DllImport("user32.dll", SetLastError=true)] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public static void MoveAbs(int x, int y) {
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    mouse_event(0x0001 | 0x8000, (int)Math.Round(x * 65535.0 / (sw - 1)), (int)Math.Round(y * 65535.0 / (sh - 1)), 0, UIntPtr.Zero);
  }
  public static void MoveRel(int dx, int dy) { mouse_event(0x0001, dx, dy, 0, UIntPtr.Zero); }
  public static void Btn(uint f) { mouse_event(f, 0, 0, 0, UIntPtr.Zero); }
  public static void Key(byte vk, bool up) { keybd_event(vk, 0, up ? 2u : 0u, UIntPtr.Zero); }
}
'@
}
if ($MoveTo.Count -eq 2) {
  $tx = $MoveTo[0]; $ty = $MoveTo[1]
  [W32M06]::MoveAbs([int]($tx - 90), [int]($ty + 70)); Start-Sleep -Milliseconds 120
  [W32M06]::MoveAbs([int]($tx + 5), [int]($ty + 4));  Start-Sleep -Milliseconds 120
  [W32M06]::MoveAbs($tx, $ty); Start-Sleep -Milliseconds 250
}
if ($Dx -ne 0 -or $Dy -ne 0) {
  for ($i = 0; $i -lt $N; $i++) {
    [W32M06]::MoveRel($Dx, $Dy)
    Start-Sleep -Milliseconds 40
  }
}
if ($Click) {
  [W32M06]::Btn(0x0002); Start-Sleep -Milliseconds 40
  [W32M06]::Btn(0x0004); Start-Sleep -Milliseconds 120
}
if ($Key -eq 'ESC') {
  [W32M06]::Key(0x1B, $false); Start-Sleep -Milliseconds 60
  [W32M06]::Key(0x1B, $true); Start-Sleep -Milliseconds 150
}
"done at $([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'))"
