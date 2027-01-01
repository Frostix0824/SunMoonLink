Add-Type -AssemblyName System.Drawing
$log = "D:\dev\SunMoonLink\docs\0.12-evidence\card3\logs"
$scr = "D:\dev\SunMoonLink\docs\0.12-evidence\card3\screens"
# 叠加窗口矩形（物理像素，客户区内坐标）= 原生画面窗口，边框是否黑看它的四边
$items = @(
  @{ tier=100; file="os_tier100.png"; bx=0; by=125; bw=1200; bh=675 },
  @{ tier=125; file="os_tier125.png"; bx=0; by=156; bw=1500; bh=844 },
  @{ tier=150; file="os_tier150.png"; bx=0; by=187; bw=1800; bh=1013 },
  @{ tier=175; file="os_tier175.png"; bx=0; by=219; bw=2100; bh=1173 }
)
function IsDark($c){ return ($c.R -lt 12 -and $c.G -lt 12 -and $c.B -lt 12) }
function ColDarkRatio($bmp,$x,$y0,$h){ $d=0;$n=0; for($y=$y0; $y -lt $y0+$h; $y+=3){ $c=$bmp.GetPixel($x,$y); $n++; if(IsDark $c){$d++} }; return [Math]::Round($d/$n,3) }
function RowDarkRatio($bmp,$y,$x0,$w){ $d=0;$n=0; for($x=$x0; $x -lt $x0+$w; $x+=3){ $c=$bmp.GetPixel($x,$y); $n++; if(IsDark $c){$d++} }; return [Math]::Round($d/$n,3) }
$out = @()
foreach($it in $items){
  $bmp = New-Object System.Drawing.Bitmap (Join-Path $log $it.file)
  $W = $bmp.Width; $H = $bmp.Height
  $L = @(); $R = @(); $T = @(); $B = @()
  foreach($i in 0..8){
    if((ColDarkRatio $bmp ($it.bx+$i) $it.by $it.bh) -gt 0.98){ $L += $i }
    $ri = $it.bw - 1 - $i
    if((ColDarkRatio $bmp ($it.bx+$ri) $it.by $it.bh) -gt 0.98){ $R += $ri }
    if((RowDarkRatio $bmp ($it.by+$i) $it.bx $it.bw) -gt 0.98){ $T += $i }
    $bi = $it.bh - 1 - $i
    if((RowDarkRatio $bmp ($it.by+$bi) $it.bx $it.bw) -gt 0.98){ $B += $bi }
  }
  $o = [ordered]@{
    tier=$it.tier; file=$it.file; image="${W}x${H}"; overlayRect="x=$($it.bx),y=$($it.by),w=$($it.bw),h=$($it.bh)";
    edgeColsTop8_L_R = "L=[$($L -join ',')] R=[$($R -join ',')] topRows=[$($T -join ',')] bottomRows=[$($B -join ',')]";
    leftDarkCols=$L.Count; rightDarkCols=$R.Count; topDarkRows=$T.Count; bottomDarkRows=$B.Count;
    col0=(ColDarkRatio $bmp $it.bx $it.by $it.bh); colLast=(ColDarkRatio $bmp ($it.bx+$it.bw-1) $it.by $it.bh); colMid=(ColDarkRatio $bmp ($it.bx+[int]($it.bw/2)) $it.by $it.bh);
    row0=(RowDarkRatio $bmp $it.by $it.bx $it.bw); rowLast=(RowDarkRatio $bmp ($it.by+$it.bh-1) $it.bx $it.bw); rowMid=(RowDarkRatio $bmp ($it.by+[int]($it.bh/2)) $it.bx $it.bw)
  }
  $out += $o
  $bmp.Dispose()
}
$out | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $log "os_pixel_analysis.json") -Encoding utf8
$out | ForEach-Object { $_ | ConvertTo-Json -Compress -Depth 6 }

# 局部放大图：取原生画面右下角/右下边缘 160x110，5 倍最近邻放大（dpr 1.25 / 1.5 各一张）
foreach($it in @(
  @{ tier=125; file="os_tier125.png"; name="dpr125_video_corner_zoom5x.png"; bx=0; by=156; bw=1500; bh=844 },
  @{ tier=150; file="os_tier150.png"; name="dpr150_video_corner_zoom5x.png"; bx=0; by=187; bw=1800; bh=1013 }
)){
  $src = New-Object System.Drawing.Bitmap (Join-Path $log $it.file)
  $cw = 160; $ch = 110
  # 取右侧边缘中下部亮色壁纸段，若有 1px 黑边会紧贴最右列一眼可见
  $sx = $it.bx + $it.bw - $cw; $sy = $it.by + [int]($it.bh * 0.55)
  $dst = New-Object System.Drawing.Bitmap ($cw*5), ($ch*5)
  $g = [System.Drawing.Graphics]::FromImage($dst)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0,0,($cw*5),($ch*5)), (New-Object System.Drawing.Rectangle $sx,$sy,$cw,$ch), [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $dst.Save((Join-Path $scr $it.name), [System.Drawing.Imaging.ImageFormat]::Png)
  $dst.Dispose(); $src.Dispose()
  Write-Output "saved $($it.name)"
}

