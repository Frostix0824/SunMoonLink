param([int]$DurationSec = 190, [string]$Out = 'luma.csv', [int]$EveryMs = 250, [int]$X = 680, [int]$Y = 421, [int]$W = 1200, [int]$H = 675)
# 卡9：每 250ms 采样客户端画面区平均亮度 / 暗像素占比 / 中心小框平均亮度，用于量化黑屏起止（纯 PowerShell + System.Drawing）
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Sm9LumaDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[Sm9LumaDpi]::SetProcessDPIAware() | Out-Null
$sw = [System.Diagnostics.Stopwatch]::StartNew()
"t_ms,abs_ms,mean,darkPct,centerMean" | Set-Content -LiteralPath $Out -Encoding UTF8
$lines = New-Object System.Collections.Generic.List[string]
$next = 0
$inv = [System.Globalization.CultureInfo]::InvariantCulture
$size = New-Object System.Drawing.Size $W, $H
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
while($sw.Elapsed.TotalSeconds -lt $DurationSec){
  $ms = [int]$sw.Elapsed.TotalMilliseconds
  if($ms -ge $next){
    $abs = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    $mean = $null; $dark = $null; $cmean = $null
    try {
      $g.CopyFromScreen($X, $Y, 0, 0, $size, [System.Drawing.CopyPixelOperation]::SourceCopy)
      $sum=0.0; $cnt=0; $d=0; $csum=0.0; $ccnt=0
      $cx0=[int]($W/2-150); $cx1=[int]($W/2+150); $cy0=[int]($H/2-90); $cy1=[int]($H/2+90)
      for($yy=4; $yy -lt $H; $yy+=24){
        for($xx=4; $xx -lt $W; $xx+=24){
          $c=$bmp.GetPixel($xx,$yy); $l=(0.299*$c.R+0.587*$c.G+0.114*$c.B)
          $sum+=$l; $cnt++; if($l -lt 12){$d++}
          if($xx -ge $cx0 -and $xx -le $cx1 -and $yy -ge $cy0 -and $yy -le $cy1){ $csum+=$l; $ccnt++ }
        }
      }
      $mean=$sum/$cnt; $dark=$d*100.0/$cnt; $cmean=$csum/$ccnt
      $lines.Add(("{0},{1},{2},{3},{4}" -f $ms,$abs,$mean.ToString('F2',$inv),$dark.ToString('F1',$inv),$cmean.ToString('F2',$inv)))
    } catch {
      $lines.Add("$ms,$abs,ERR,ERR,ERR")
    }
    if($lines.Count -ge 16){ Add-Content -LiteralPath $Out -Value $lines -Encoding UTF8; $lines.Clear() }
    $next = $ms + $EveryMs
  }
  Start-Sleep -Milliseconds 15
}
if($lines.Count -gt 0){ Add-Content -LiteralPath $Out -Value $lines -Encoding UTF8 }
$g.Dispose(); $bmp.Dispose()
"saved $Out elapsed=$([int]$sw.Elapsed.TotalSeconds)s"
