param(
  [string]$Out = "shotall.png",
  [int]$X = [int]::MinValue,
  [int]$Y = [int]::MinValue,
  [int]$W = 0,
  [int]$H = 0
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
if ($X -eq [int]::MinValue) { $X = $vs.X }
if ($Y -eq [int]::MinValue) { $Y = $vs.Y }
if ($W -le 0) { $W = $vs.Width }
if ($H -le 0) { $H = $vs.Height }
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen((New-Object System.Drawing.Point $X, $Y), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size $W, $H))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "saved $Out rect=$X,$Y,${W}x${H} virtual=$($vs.X),$($vs.Y),$($vs.Width),$($vs.Height)"
