param([int]$DurationSec = 155, [string]$Dir = 'frames', [int]$EveryMs = 1000, [int]$X = 680, [int]$Y = 296, [int]$W = 1200, [int]$H = 800)
# 卡9：每秒整窗客户区截图（JPEG），文件名纯 ASCII，供挑选断网状态提示截图
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Sm9FrDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[Sm9FrDpi]::SetProcessDPIAware() | Out-Null
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$csv = Join-Path $Dir 'frames.csv'
't_ms,abs_ms,file' | Set-Content -LiteralPath $csv -Encoding UTF8
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$next = 0; $idx = 0
$size = New-Object System.Drawing.Size $W, $H
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters 1
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]82)
$buf = New-Object System.Collections.Generic.List[string]
while($sw.Elapsed.TotalSeconds -lt $DurationSec){
  $ms=[int]$sw.Elapsed.TotalMilliseconds
  if($ms -ge $next){
    $abs=[DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    $name=("f{0:d3}.jpg" -f $idx)
    try {
      $g.CopyFromScreen($X,$Y,0,0,$size,[System.Drawing.CopyPixelOperation]::SourceCopy)
      $bmp.Save((Join-Path $Dir $name), $codec, $ep)
      $buf.Add("$ms,$abs,$name")
    } catch { $buf.Add("$ms,$abs,ERR") }
    if($buf.Count -ge 8){ Add-Content -LiteralPath $csv -Value $buf -Encoding UTF8; $buf.Clear() }
    $idx++; $next=$ms+$EveryMs
  }
  Start-Sleep -Milliseconds 15
}
if($buf.Count -gt 0){ Add-Content -LiteralPath $csv -Value $buf -Encoding UTF8 }
$g.Dispose(); $bmp.Dispose()
"saved frames dir=$Dir count=$idx elapsed=$([int]$sw.Elapsed.TotalSeconds)s"
