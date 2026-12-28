param(
  [Parameter(Mandatory=$true)][string]$Out,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 2560,
  [int]$H = 1440,
  [switch]$Full
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
if (-not ('ShotFix1' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class ShotFix1 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X;public int Y;}
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO{public int cbSize;public int flags;public IntPtr hCursor;public POINT pt;}
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO c);
  [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr hIcon, int cx, int cy, uint step, IntPtr brush, uint flags);
  public static string Draw(IntPtr hdc,int x0,int y0){var ci=new CURSORINFO();ci.cbSize=Marshal.SizeOf(typeof(CURSORINFO));GetCursorInfo(ref ci);bool ok=DrawIconEx(hdc,ci.pt.X-x0,ci.pt.Y-y0,ci.hCursor,0,0,0,IntPtr.Zero,3);return "x="+ci.pt.X+" y="+ci.pt.Y+" flags="+ci.flags+" h=0x"+ci.hCursor.ToInt64().ToString("X")+" draw="+ok;}
}
'@
}
if ($Full) { $X=0; $Y=0; $W=2560; $H=1440 }
$bmp=[System.Drawing.Bitmap]::new($W,$H)
$g=[System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($X,$Y,0,0,[System.Drawing.Size]::new($W,$H))
$hdc=$g.GetHdc()
try { $info=[ShotFix1]::Draw($hdc,$X,$Y) } finally { $g.ReleaseHdc($hdc); $g.Dispose() }
$bmp.Save($Out,[System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"$Out cursor=[$info] at=$([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'))"