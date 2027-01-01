param(
  [Parameter(Position=0, Mandatory=$true)][string]$Op,
  [Parameter(Position=1)][int]$A1 = 0,
  [Parameter(Position=2)][int]$A2 = 0,
  [Parameter(Position=3)][int]$A3 = 0,
  [Parameter(Position=4)][int]$A4 = 0,
  [int]$Steps = 30,
  [int]$HoldMs = 0
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SmlMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public struct POINT { public int X; public int Y; }
  public static void Down(uint f){ mouse_event(f,0,0,0,UIntPtr.Zero); }
  public static void Up(uint f){ mouse_event(f,0,0,0,UIntPtr.Zero); }
  public static void Move(int x,int y){ SetCursorPos(x,y); }
  public static string Pos(){ POINT p; GetCursorPos(out p); return p.X + "," + p.Y; }
}
'@
try { [SmlMouse]::SetProcessDPIAware() | Out-Null } catch {}
$L = 0x0002; $LU = 0x0004

function MoveTo([int]$x,[int]$y){ [SmlMouse]::Move($x,$y) | Out-Null }
function Click([int]$x,[int]$y){
  MoveTo $x $y; Start-Sleep -Milliseconds 120
  [SmlMouse]::Down($L); Start-Sleep -Milliseconds 60; [SmlMouse]::Up($LU); Start-Sleep -Milliseconds 120
}

switch ($Op) {
  'pos' { Write-Output ([SmlMouse]::Pos()) }
  'move' { MoveTo $A1 $A2; Write-Output "move $A1,$A2" }
  'click' { Click $A1 $A2; Write-Output "click $A1,$A2" }
  'down' { MoveTo $A1 $A2; Start-Sleep -Milliseconds 120; [SmlMouse]::Down($L); Write-Output "down $A1,$A2" }
  'up' { [SmlMouse]::Up($LU); Write-Output "up $([SmlMouse]::Pos())" }
  'drag' {
    # drag x1 y1 x2 y2  (move to x1,y1, press, move in steps, hold at end, release)
    MoveTo $A1 $A2; Start-Sleep -Milliseconds 250
    [SmlMouse]::Down($L); Start-Sleep -Milliseconds 200
    for ($i = 1; $i -le $Steps; $i++) {
      $x = [int]($A1 + ($A3 - $A1) * $i / $Steps)
      $y = [int]($A2 + ($A4 - $A2) * $i / $Steps)
      MoveTo $x $y
      Start-Sleep -Milliseconds 25
    }
    if ($HoldMs -gt 0) { Start-Sleep -Milliseconds $HoldMs }
    [SmlMouse]::Up($LU); Start-Sleep -Milliseconds 150
    Write-Output "drag $A1,$A2 -> $A3,$A4 steps=$Steps hold=$HoldMs; now=$( [SmlMouse]::Pos() )"
  }
  default { Write-Output "unknown op $Op" }
}
