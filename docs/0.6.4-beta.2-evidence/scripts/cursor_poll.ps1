# 0.6.4-B evidence: high-rate poll of local cursor visibility (GetCursorInfo flags/hCursor); logs transitions only.
# Usage: cursor_poll.ps1 -Out <csv> -DurationSec 35
param(
  [Parameter(Mandatory=$true)][string]$Out,
  [int]$DurationSec = 35
)
$ErrorActionPreference = 'Stop'
if (-not ('W32CurPoll064' -as [type])) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W32CurPoll064 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X;public int Y;}
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO{public int cbSize;public int flags;public IntPtr hCursor;public POINT pt;}
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO c);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  public static string Read() {
    CURSORINFO ci = new CURSORINFO(); ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
    GetCursorInfo(ref ci);
    POINT p; GetCursorPos(out p);
    return ci.flags + "," + ci.hCursor.ToInt64().ToString("X") + "," + p.X + "," + p.Y;
  }
}
'@
}
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$end = $DurationSec * 1000
$w = New-Object System.IO.StreamWriter($Out, $false, (New-Object System.Text.UTF8Encoding($false)))
$w.WriteLine("ms,flags,hcur,x,y")
$prev = ''
$n = 0
try {
  while ($sw.ElapsedMilliseconds -lt $end) {
    $s = [W32CurPoll064]::Read()
    $n++
    $key = $s.Split(',')[0] + ',' + $s.Split(',')[1]
    if ($key -ne $prev) { $w.WriteLine("$($sw.ElapsedMilliseconds),$s"); $prev = $key }
  }
  $w.WriteLine("$($sw.ElapsedMilliseconds),END,$samples=$n")
} finally { $w.Close() }
"polled=$n until $($sw.ElapsedMilliseconds)ms -> $Out"