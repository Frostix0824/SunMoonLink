# 0.6-A evidence: full primary-screen capture WITH the local OS cursor drawn in.
# GDI CopyFromScreen does not include the cursor; ffmpeg gdigrab (-draw_mouse 1) paints it.
# Host FROSTIX has two displays (virtual desktop 5120x1600, primary 2560x1440 at x=2560), so
# we grab "desktop" and crop the primary screen rect out of it.
# Usage: powershell -File shot_cur.ps1 -Out <abs.png> [-Tag name]
param(
  [Parameter(Mandatory=$true)][string]$Out,
  [string]$Tag = ''
)
$ErrorActionPreference = 'Stop'
$FF = 'D:\software\ffmpeg-9.0.1-essentials_build\bin\ffmpeg.exe'
if (-not ('CurInfo06' -as [type])) {
  Add-Type @'
using System;using System.Runtime.InteropServices;
public class CurInfo06 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT{public int X;public int Y;}
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO{public int cbSize;public int flags;public IntPtr hCursor;public POINT ptScreenPos;}
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO p);
  public static string Read() { CURSORINFO ci = new CURSORINFO(); ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO)); GetCursorInfo(ref ci); return "x=" + ci.ptScreenPos.X + " y=" + ci.ptScreenPos.Y + " flags=" + ci.flags + " (1=visible,0=hidden)"; }
}
'@
}
$cur = [CurInfo06]::Read()
# 5 tries: gdigrab occasionally grabs a black/first frame right after display changes
for ($i = 1; $i -le 5; $i++) {
  & $FF -hide_banner -loglevel error -f gdigrab -framerate 1 -draw_mouse 1 -i desktop `
    -vf "crop=2560:1440:2560:0" -frames:v 1 -y $Out
  if ($LASTEXITCODE -eq 0 -and (Test-Path $Out) -and (Get-Item $Out).Length -gt 20000) { break }
  Start-Sleep -Milliseconds 250
}
$cur2 = [CurInfo06]::Read()
$line = "$Tag file=$Out cursor_before=[$cur] cursor_after=[$cur2] at=$([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'))"
$line
if ($Tag) { Add-Content -LiteralPath (Join-Path (Split-Path $Out) '..\logs\shots.log') -Value $line -Encoding utf8 }