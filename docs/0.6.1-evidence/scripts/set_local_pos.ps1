param([Parameter(Mandatory=$true)][string]$Pos)
$ErrorActionPreference = 'Stop'
if (-not ('SetPosW32' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class SetPosW32 {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X;public int Y;}
  public static string Set(int x,int y){ bool ok=SetCursorPos(x,y); POINT p; GetCursorPos(out p); return "ok="+ok+" pos="+p.X+","+p.Y; }
}
'@
}
$a = $Pos -split ','
[SetPosW32]::Set([int]$a[0], [int]$a[1])