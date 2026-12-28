param(
  [string]$OutDir = 'D:\dev\SunMoonLink\docs\0.6.1-evidence\screens',
  [string]$Prefix = 'frame',
  [int]$Count = 12,
  [int]$IntervalMs = 250,
  [int]$X = 680,
  [int]$Y = 427,
  [int]$W = 1200,
  [int]$H = 672,
  [string]$LogFile = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$times = New-Object System.Collections.Generic.List[string]
for ($i = 0; $i -lt $Count; $i++) {
  $bmp = New-Object System.Drawing.Bitmap $W, $H
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $W, $H))
  $g.Dispose()
  $ms = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  $name = ('{0}_{1:D3}_{2}.png' -f $Prefix, $i, $ms)
  $path = Join-Path $OutDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $times.Add(('{0} {1} {2}' -f $i, $ms, $name))
  if ($i -lt ($Count - 1)) { Start-Sleep -Milliseconds $IntervalMs }
}
if ($LogFile) { [System.IO.File]::WriteAllLines($LogFile, $times, (New-Object System.Text.UTF8Encoding($false))) }
$times | ForEach-Object { $_ }