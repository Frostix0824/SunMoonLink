param([string]$In, [string]$Out, [int]$MaxW = 1600)
# 把大截图缩成小图用于查看/贴文档（原图保留）
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile($In)
$scale = [Math]::Min(1.0, $MaxW / $src.Width)
$w = [int]($src.Width * $scale); $h = [int]($src.Height * $scale)
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($src, 0, 0, $w, $h)
if ($Out -match '\.jpg$') {
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]85)
  $bmp.Save($Out, $codec, $ep)
} else { $bmp.Save($Out) }
$g.Dispose(); $bmp.Dispose(); $src.Dispose()
"$Out ${w}x${h}"
