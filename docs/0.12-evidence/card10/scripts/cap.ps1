param([int]$Sec=10, [int]$IntervalMs=200, [string]$OutCsv='', [string]$FramesDir='', [string]$Region='0,60,2560,1380', [int]$FrameW=0)
$src = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public class CapStat {
  public static double[] Stat(Bitmap bmp, int step){
    int w = bmp.Width, h = bmp.Height;
    var bd = bmp.LockBits(new Rectangle(0,0,w,h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    int stride = bd.Stride; byte[] buf = new byte[stride*h];
    Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
    bmp.UnlockBits(bd);
    double sum=0; long n=0, d8=0, d16=0, d24=0, d32=0, hi=0;
    for(int y=0;y<h;y+=step){ int row=y*stride; for(int x=0;x<w;x+=step){ int i=row+x*4; double b=buf[i], g=buf[i+1], r=buf[i+2]; double l=0.114*b+0.587*g+0.299*r; sum+=l; n++; if(l<8)d8++; if(l<16)d16++; if(l<24)d24++; if(l<32)d32++; if(l>=48)hi++; } }
    return new double[]{ sum/n, (double)d8/n, (double)d16/n, (double)d24/n, (double)d32/n, (double)hi/n, (double)n };
  }
}
'@
if(-not ('CapStat' -as [type])) { Add-Type -TypeDefinition $src -ReferencedAssemblies @('System.Drawing.Common','System.Drawing.Primitives') }
Add-Type -AssemblyName System.Drawing
$p = $Region.Split(',') | ForEach-Object { [int]$_ }
$rx=$p[0]; $ry=$p[1]; $rw=$p[2]; $rh=$p[3]
if($FramesDir){ New-Item -ItemType Directory -Force $FramesDir | Out-Null }
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('t_ms,mean_luma,frac_lt8,frac_lt16,frac_lt24,frac_lt32,frac_ge48') | Out-Null
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$next = 0; $idx = 0
while($sw.ElapsedMilliseconds -lt $Sec*1000){
  $t = $sw.ElapsedMilliseconds
  $bmp = New-Object System.Drawing.Bitmap $rw,$rh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($rx,$ry,0,0,(New-Object System.Drawing.Size $rw,$rh))
  $g.Dispose()
  $st = [CapStat]::Stat($bmp, 6)
  $lines.Add(('{0},{1:F1},{2:F4},{3:F4},{4:F4},{5:F4},{6:F4}' -f $t,$st[0],$st[1],$st[2],$st[3],$st[4],$st[5])) | Out-Null
  if($FramesDir){
    $saved = $bmp
    if($FrameW -gt 0 -and $FrameW -lt $rw){
      $nh = [int]($rh * $FrameW / $rw)
      $small = New-Object System.Drawing.Bitmap $FrameW,$nh
      $gs = [System.Drawing.Graphics]::FromImage($small)
      $gs.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $gs.DrawImage($bmp,0,0,$FrameW,$nh)
      $gs.Dispose()
      $fn = Join-Path $FramesDir ('f{0:D3}_t{1}.jpg' -f $idx,$t)
      $small.Save($fn, [System.Drawing.Imaging.ImageFormat]::Jpeg)
      $small.Dispose()
    } else {
      $fn = Join-Path $FramesDir ('f{0:D3}_t{1}.jpg' -f $idx,$t)
      $bmp.Save($fn, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    }
  }
  $bmp.Dispose()
  $idx++
  $next += $IntervalMs
  $remain = $next - $sw.ElapsedMilliseconds
  if($remain -gt 0){ [System.Threading.Thread]::Sleep([int]$remain) }
}
if($OutCsv){ $lines | Set-Content -Path $OutCsv -Encoding utf8 }
"captured $idx frames in $($sw.ElapsedMilliseconds) ms -> $OutCsv"
# 摘要：统计 mean<12 的帧
$rows = $lines | Select-Object -Skip 1
$dark = $rows | Where-Object { [double]($_.Split(',')[1]) -lt 12 }
"dark(mean<12) frames: $($dark.Count) / $($rows.Count)"
if($dark.Count){ "first dark t=" + ($dark | Select-Object -First 1).Split(',')[0] + " last dark t=" + ($dark | Select-Object -Last 1).Split(',')[0] }
