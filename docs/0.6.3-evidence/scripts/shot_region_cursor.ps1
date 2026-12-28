# 0.6.3-B evidence: system-level region capture (GDI CopyFromScreen, captures the native child video window)
# plus manual composite of the current local OS cursor at its on-screen position (GDI does not paint the cursor).
# Usage: shot_region_cursor.ps1 -Out <abs.png> [-Rect x,y,w,h] [-Tag name] [-NoCursor]
param(
  [Parameter(Mandatory=$true)][string]$Out,
  [string]$Rect = '680,427,1200,643',
  [string]$Tag = '',
  [switch]$NoCursor
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
if (-not ('CurDraw63' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class CurDraw63 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X;public int Y;}
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO{public int cbSize;public int flags;public IntPtr hCursor;public POINT pt;}
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO c);
  [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr hIcon, int cx, int cy, uint step, IntPtr brush, uint flags);
  public static string Draw(IntPtr hdc, int originX, int originY, int w, int h, bool skip) {
    CURSORINFO ci = new CURSORINFO(); ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
    GetCursorInfo(ref ci);
    string info = "x=" + ci.pt.X + " y=" + ci.pt.Y + " flags=" + ci.flags + " h=0x" + ci.hCursor.ToInt64().ToString("X");
    if (!skip && ci.flags == 1 && ci.hCursor != IntPtr.Zero) {
      int dx = ci.pt.X - originX, dy = ci.pt.Y - originY;
      if (dx >= 0 && dy >= 0 && dx < w && dy < h) {
        bool ok = DrawIconEx(hdc, dx, dy, ci.hCursor, 0, 0, 0, IntPtr.Zero, 3);
        info += " drawn=" + ok + " at=" + dx + "," + dy;
      } else { info += " outside_region"; }
    }
    return info;
  }
}
'@
}
$a = $Rect -split ','
$x = [int]$a[0]; $y = [int]$a[1]; $w = [int]$a[2]; $h = [int]$a[3]
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
$hdc = $g.GetHdc()
try { $info = [CurDraw63]::Draw($hdc, $x, $y, $w, $h, [bool]$NoCursor) } finally { $g.ReleaseHdc($hdc); $g.Dispose() }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$line = "$Tag file=$Out rect=$Rect cursor=[$info] noCursor=$([bool]$NoCursor) at=$([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'))"
$line
if ($Tag) { Add-Content -LiteralPath (Join-Path (Split-Path $Out) '..\logs\shots.log') -Value $line -Encoding utf8 }