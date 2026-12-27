# 0.5-B7-4 验收 e：回读帧（SML_DUMP_BACK）在点球前后是否连续、不断档
# 做法：重挂一场让 presented 计数从 0 开始；presented≈60 点球开菜单，等 back_118/238/359 三张回读帧，
# 每张都算亮度；同时记 core 日志里 "rect 0x0 -> overlay hidden by request" 的累计次数。
param(
  [string]$OutDir = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball-fix\dumpback-e',
  [string]$OutTsv = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball-fix\dumpback-e.tsv'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$DIR  = "$ROOT\docs\0.5-B7-evidence\ball-fix"
$CORE = "$ROOT\core\build\stream-ui.tab1.log"
$DUMP = "$DIR\dump"

function Talk($expr) {
  $raw = & node "$DIR\cdp2.js" eval $expr
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $expr" }
  return ($raw | ConvertFrom-Json)
}
function Measure-Lum($img) {
  $sm = New-Object System.Drawing.Bitmap 64, 36
  $g2 = [System.Drawing.Graphics]::FromImage($sm)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g2.DrawImage($img, 0, 0, 64, 36); $g2.Dispose()
  $sum = 0.0; $sum2 = 0.0; $n = 0
  for ($i = 0; $i -lt 64; $i++) { for ($j = 0; $j -lt 36; $j++) {
    $c = $sm.GetPixel($i, $j); $l = 0.299*$c.R + 0.587*$c.G + 0.114*$c.B
    $sum += $l; $sum2 += $l*$l; $n++ } }
  $sm.Dispose()
  $mean = [math]::Round($sum/$n, 2)
  $sd = [math]::Round([math]::Sqrt([math]::Max(0, $sum2/$n - ($sum/$n)*($sum/$n))), 2)
  return @($mean, $sd)
}
function Wait-Back($num, $timeoutSec) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $timeoutSec) {
    $hit = Get-ChildItem $DUMP -Filter 'back_*.bmp' -ErrorAction SilentlyContinue |
      Where-Object { [int]($_.BaseName -replace 'back_','') -ge $num } |
      Sort-Object { [int]($_.BaseName -replace 'back_','') } | Select-Object -First 1
    if ($hit) {
      $last = -1
      for ($k = 0; $k -lt 25; $k++) {
        $sz = (Get-Item $hit.FullName).Length
        if ($sz -eq $last -and $sz -gt 100000) { return $hit }
        $last = $sz; Start-Sleep -Milliseconds 120
      }
      return $hit
    }
    Start-Sleep -Milliseconds 100
  }
  return $null
}
function Save-Back($file, $tag) {
  if (-not $file) { return $null }
  $img = [System.Drawing.Image]::FromFile($file.FullName)
  $png = "$OutDir\$tag`_$($file.BaseName).png"
  $img.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
  $lum = Measure-Lum $img
  $w = $img.Width; $h = $img.Height; $img.Dispose()
  return @{ frame = $file.BaseName; file = (Split-Path $png -Leaf); w = $w; h = $h; meanL = $lum[0]; sdL = $lum[1] }
}
function Rect0x0 {
  if (-not (Test-Path $CORE)) { return -1 }
  try {
    $fs = [System.IO.File]::Open($CORE, 'Open', 'Read', 'ReadWrite')
    $sr = New-Object System.IO.StreamReader($fs); $t = $sr.ReadToEnd(); $sr.Dispose(); $fs.Dispose()
  } catch { return -1 }
  return ([regex]::Matches($t, 'rect 0x0 -> overlay hidden by request')).Count
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# 1) 确保在无边框全屏
$isFull = Talk "({full:S.full, disp:S.rd.dispMode})"
if (-not $isFull.full) {
  Talk "(async()=>{ await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,1600)); return 1; })()" | Out-Null
  Start-Sleep -Milliseconds 900
}

# 2) 清 dump + 重挂（presented 从 0 开始）
Get-ChildItem $DUMP -Filter 'back_*.bmp' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Talk "(function(){ S.ballMenu=false; render(); return 1; })()" | Out-Null
Talk "(async()=>{ const t=S.tabs[0]; if(t){ await videoUnmount(t.id); } await new Promise(r=>setTimeout(r,1600)); await startStreamFlow(false); return 1; })()" | Out-Null
Start-Sleep -Milliseconds 2600
$st0 = Talk "({remote:S.remote, full:S.full, ballMenu:S.ballMenu})"

# 3) presented 还小的时候点球开菜单
& pwsh -File "$SCR\ballinput.ps1" -X 2512 -Y 50 | Out-Null
Start-Sleep -Milliseconds 400
$opened = Talk "({ballMenu:S.ballMenu})"

# 4) 等 back_118（菜单开着）
$b118 = Save-Back (Wait-Back 118 14) 'menu-open'
$cm1 = & node "$DIR\cdp2.js" eval "(function(){ const m=document.getElementById('cmenu'); return { show:m.classList.contains('show'), items:m.children.length }; })()" chrome.html
$menuStill = Talk "({ballMenu:S.ballMenu})"

# 5) 关菜单，等 back_238 / back_359（菜单关着）
& pwsh -File "$SCR\ballinput.ps1" -X 2512 -Y 50 | Out-Null
Start-Sleep -Milliseconds 400
$closed = Talk "({ballMenu:S.ballMenu})"
$b238 = Save-Back (Wait-Back 238 14) 'menu-closed'
$b359 = Save-Back (Wait-Back 359 14) 'menu-closed2'
$r0 = Rect0x0
$cm2 = & node "$DIR\cdp2.js" eval "(function(){ const m=document.getElementById('cmenu'); return { show:m.classList.contains('show') }; })()" chrome.html

$rows = @()
$rows += "tag`tframe`tw`th`tmeanL`tsdL"
foreach ($b in @(@('menu-open', $b118), @('menu-closed', $b238), @('menu-closed2', $b359))) {
  if ($b[1]) { $rows += ("{0}`t{1}`t{2}`t{3}`t{4}`t{5}" -f $b[0], $b[1].frame, $b[1].w, $b[1].h, $b[1].meanL, $b[1].sdL) }
  else { $rows += ("{0}`tMISSING`t-`t-`t-`t-" -f $b[0]) }
}
$rows += ""
$rows += ("ballMenuAfterOpen`t" + $opened.ballMenu)
$rows += ("menuWinShowAt118`t" + $cm1.show)
$rows += ("menuItemsAt118`t" + $cm1.items)
$rows += ("ballMenuStillOpen`t" + $menuStill.ballMenu)
$rows += ("ballMenuAfterClose`t" + $closed.ballMenu)
$rows += ("menuWinShowAtEnd`t" + $cm2.show)
$rows += ("rect0x0_total`t" + $r0)
$rows += ("stateBefore`t" + ($st0 | ConvertTo-Json -Compress))
$rows | Set-Content -LiteralPath $OutTsv -Encoding utf8
$rows | ForEach-Object { $_ }
