# 0.6-A evidence: primary-screen GDI capture + manual DrawIconEx of the current local OS cursor.
# Used when the cursor is over the Electron fullscreen overlay (Chromium supplies a colour alpha
# cursor that ffmpeg gdigrab paints as a white square). GDI does not draw the cursor itself,
# so we composite GetCursorInfo().hCursor with DrawIconEx(DI_NORMAL) at the cursor hot-spot.
param([Parameter(Mandatory=$true)][string]$Out,[string]$Tag='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
if (-not ('CurDraw06' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class CurDraw06 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X;public int Y;}
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO{public int cbSize;public int flags;public IntPtr hCursor;public POINT pt;}
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO c);
  [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr hIcon, int cx, int cy, uint step, IntPtr brush, uint flags);
  public static string Draw(IntPtr hdc, int x, int y) {
    CURSORINFO ci = new CURSORINFO(); ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
    GetCursorInfo(ref ci);
    string info = "x=" + ci.pt.X + " y=" + ci.pt.Y + " flags=" + ci.flags + " h=0x" + ci.hCursor.ToInt64().ToString("X");
    if (ci.flags == 1 && ci.hCursor != IntPtr.Zero) { bool ok = DrawIconEx(hdc, x, y, ci.hCursor, 0, 0, 0, IntPtr.Zero, 3); info += " draw=" + ok; }
    return info;
  }
}
'@
}
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size, [System.Drawing.CopyPixelOperation]::SourceCopy)
$hdc = $g.GetHdc()
try { $info = [CurDraw06]::Draw($hdc, 0, 0) } finally { $g.ReleaseHdc($hdc); $g.Dispose() }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$line = "$Tag file=$Out cursor=[$info] at=$([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'))"
$line
if ($Tag) { Add-Content -LiteralPath (Join-Path (Split-Path $Out) '..\logs\shots.log') -Value $line -Encoding utf8 }