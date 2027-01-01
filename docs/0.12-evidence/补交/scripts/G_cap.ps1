param([int]$Ms=16000, [int]$IntervalMs=200, [string]$OutCsv='', [string]$Region='1280,421,600,675')
# 0.12-10 任务A：200ms 截取主窗视频右半区，算 mean_luma（<12 判黑），带 epoch 毫秒便于与 t0 对齐
$src = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public class CapStat10 {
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
if(-not ('CapStat10' -as [type])) { Add-Type -TypeDefinition $src -ReferencedAssemblies @('System.Drawing.Common','System.Drawing.Primitives') }
Add-Type -AssemblyName System.Drawing
$p = $Region.Split(',') | ForEach-Object { [int]$_ }
$rx=$p[0]; $ry=$p[1]; $rw=$p[2]; $rh=$p[3]
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('t_ms,abs_ms,mean_luma,frac_lt8,frac_lt16,frac_lt24,frac_lt32,frac_ge48') | Out-Null
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$next = 0; $idx = 0
while($sw.ElapsedMilliseconds -lt $Ms){
  $t = $sw.ElapsedMilliseconds
  $abs = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  $bmp = New-Object System.Drawing.Bitmap $rw,$rh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($rx,$ry,0,0,(New-Object System.Drawing.Size $rw,$rh))
  $g.Dispose()
  $st = [CapStat10]::Stat($bmp, 6)
  $lines.Add(('{0},{1},{2:F1},{3:F4},{4:F4},{5:F4},{6:F4},{7:F4}' -f $t,$abs,$st[0],$st[1],$st[2],$st[3],$st[4],$st[5])) | Out-Null
  $bmp.Dispose()
  $idx++
  $next += $IntervalMs
  $remain = $next - $sw.ElapsedMilliseconds
  if($remain -gt 0){ [System.Threading.Thread]::Sleep([int]$remain) }
}
if($OutCsv){ $lines | Set-Content -Path $OutCsv -Encoding utf8 }
"captured $idx frames in $($sw.ElapsedMilliseconds) ms -> $OutCsv"
$rows = $lines | Select-Object -Skip 1
$dark = $rows | Where-Object { [double]($_.Split(',')[2]) -lt 12 }
"dark(mean<12) frames: $($dark.Count) / $($rows.Count)"
if($dark.Count){ "first dark t=" + ($dark | Select-Object -First 1).Split(',')[0] + " last dark t=" + ($dark | Select-Object -Last 1).Split(',')[0] }
