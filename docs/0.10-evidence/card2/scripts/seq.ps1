param(
  [Parameter(Mandatory=$true)][string]$Prefix,
  [int]$Count = 10,
  [int]$IntervalMs = 250,
  [int]$DelayMs = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if ($DelayMs -gt 0) { Start-Sleep -Milliseconds $DelayMs }
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$w = $b.Width; $h = $b.Height
for ($i = 0; $i -lt $Count; $i++) {
  $t0 = Get-Date
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.X, $b.Y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $g.Dispose()
  $out = "{0}_{1:000}.png" -f $Prefix, $i
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  "$out $($t0.ToString('HH:mm:ss.fff'))" | Add-Content -Path ($Prefix + '_times.txt')
  $spent = ((Get-Date) - $t0).TotalMilliseconds
  $wait = $IntervalMs - $spent
  if ($wait -gt 0 -and $i -lt ($Count - 1)) { Start-Sleep -Milliseconds ([int]$wait) }
}
