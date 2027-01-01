param(
  [int]$Seconds = 18,
  [int]$IntervalMs = 100,
  [string]$OutCsv = 'D:\dev\SunMoonLink\docs\0.11-evidence\card8\logs\switchback_frames.csv',
  [string]$ProbeFile = 'D:\dev\SunMoonLink\core\build\testdata\slot-rect.json'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$rect = $null
try {
  $j = Get-Content -LiteralPath $ProbeFile -Raw | ConvertFrom-Json
  if ($j.rect -and [int]$j.rect.w -ge 64 -and [int]$j.rect.h -ge 64 -and [int]$j.rect.x -ge 0 -and [int]$j.rect.y -ge 0) { $rect = $j.rect }
} catch { }
if (-not $rect) {
  $p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($p) {
    $sig = @'
using System;
using System.Runtime.InteropServices;
public class W32Cap {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
    if (-not ('W32Cap' -as [type])) { Add-Type -TypeDefinition $sig }
    $r = New-Object W32Cap+RECT
    [W32Cap]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
    $rect = @{ x = $r.Left; y = $r.Top; w = ($r.Right - $r.Left); h = ($r.Bottom - $r.Top) }
  }
}
if (-not $rect) { throw 'no rect' }
$rx = [int]$rect.x; $ry = [int]$rect.y; $rw = [int]$rect.w; $rh = [int]$rect.h
if ($rw -lt 64 -or $rh -lt 64) { throw "bad rect ${rw}x${rh}" }
New-Item -ItemType Directory -Force -Path (Split-Path $OutCsv) | Out-Null
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('epochMs,meanL,sdL,edge')
$bmp = New-Object System.Drawing.Bitmap $rw, $rh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$w = 96; $h = 54
$small = New-Object System.Drawing.Bitmap $w, $h
$g2 = [System.Drawing.Graphics]::FromImage($small)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
$endMs = $Seconds * 1000
while ($sw.ElapsedMilliseconds -lt $endMs) {
  try {
    $g.CopyFromScreen($rx, $ry, 0, 0, (New-Object System.Drawing.Size($rw, $rh)))
    $g2.DrawImage($bmp, 0, 0, $w, $h)
    $gray = New-Object 'double[,]' $w, $h
    $sum = 0.0; $sum2 = 0.0; $n = 0
    for ($i = 0; $i -lt $w; $i += 2) {
      for ($j = 0; $j -lt $h; $j += 2) {
        $c = $small.GetPixel($i, $j)
        $l = 0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B
        $gray[$i, $j] = $l
        $sum += $l; $sum2 += $l * $l; $n++
      }
    }
    $mean = $sum / $n
    $sd = [math]::Sqrt([math]::Max(0, $sum2 / $n - $mean * $mean))
    $edge = 0.0; $en = 0
    for ($i = 0; $i -lt $w - 2; $i += 2) {
      for ($j = 0; $j -lt $h - 2; $j += 2) {
        $dx = $gray[($i + 2), $j] - $gray[$i, $j]
        $dy = $gray[$i, ($j + 2)] - $gray[$i, $j]
        $edge += [math]::Abs($dx) + [math]::Abs($dy); $en++
      }
    }
    $edge = if ($en -gt 0) { $edge / $en } else { 0 }
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $lines.Add(('{0},{1:F2},{2:F2},{3:F2}' -f $ts, $mean, $sd, $edge))
  } catch { }
  $remain = $IntervalMs - ($sw.ElapsedMilliseconds % $IntervalMs)
  if ($remain -gt 0 -and $remain -lt $IntervalMs) { Start-Sleep -Milliseconds $remain }
}
$g.Dispose(); $g2.Dispose(); $small.Dispose(); $bmp.Dispose()
Set-Content -LiteralPath $OutCsv -Value $lines -Encoding utf8
Write-Output "captured $($lines.Count - 1) frames rect=$rx,$ry,${rw}x${rh} -> $OutCsv"
