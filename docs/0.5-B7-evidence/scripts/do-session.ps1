# 0.5-B7-2 evidence: run ONE streaming session with two ball clicks (group A then group B)
# and capture the four evidence streams for each group.
# Usage: powershell -File do-session.ps1 -TagA r1A -TagB r1B
param(
  [Parameter(Mandatory=$true)][string]$TagA,
  [Parameter(Mandatory=$true)][string]$TagB,
  [string]$Dir = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball',
  [int]$WaitA = 118,
  [int]$WaitB = 238,
  [switch]$NoRemount
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$DUMP = "$Dir\dump"
$CORE = "$ROOT\core\build\stream-ui.tab1.log"
$APPLOG = "$env:APPDATA\SunMoonLink\logs\app-$(Get-Date -Format yyyyMMdd).log"

function Talk($expr) {
  $raw = & node "$SCR\cdp.js" eval $expr
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $expr" }
  $o = $raw | ConvertFrom-Json
  # cdp.js 对字符串结果会多包一层 JSON 引号；只有看起来是对象/数组时才再解析一层
  if ($o -is [string] -and $o -match '^[\[\{]') { $o = $o | ConvertFrom-Json }
  return $o
}

function NowMs { [DateTimeOffset]::Now.ToUnixTimeMilliseconds() }
function Stamp { [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz') }

function Read-Shared($path) {
  if (-not (Test-Path $path)) { return '' }
  try {
    $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
    $sr = New-Object System.IO.StreamReader($fs)
    $txt = $sr.ReadToEnd()
    $sr.Dispose(); $fs.Dispose()
    return $txt
  } catch { return '' }
}

function Wait-Back($num, $timeoutSec) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $timeoutSec) {
    $hit = Get-ChildItem $DUMP -Filter 'back_*.bmp' -ErrorAction SilentlyContinue |
      Where-Object { [int]($_.BaseName -replace 'back_','') -ge $num } |
      Sort-Object { [int]($_.BaseName -replace 'back_','') } | Select-Object -First 1
    if ($hit) {
      # wait until the BMP stops growing, otherwise we copy a half-written file
      $last = -1
      for ($k = 0; $k -lt 20; $k++) {
        $sz = (Get-Item $hit.FullName).Length
        if ($sz -eq $last -and $sz -gt 100000) { return $hit }
        $last = $sz
        Start-Sleep -Milliseconds 120
      }
      return $hit
    }
    Start-Sleep -Milliseconds 120
  }
  return $null
}

function Measure-Lum($bmp) {
  $sm = New-Object System.Drawing.Bitmap 64, 36
  $g2 = [System.Drawing.Graphics]::FromImage($sm)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g2.DrawImage($bmp, 0, 0, 64, 36)
  $g2.Dispose()
  $sum = 0.0; $sum2 = 0.0; $n = 0
  for ($i = 0; $i -lt 64; $i++) { for ($j = 0; $j -lt 36; $j++) {
    $c = $sm.GetPixel($i, $j); $l = 0.299*$c.R + 0.587*$c.G + 0.114*$c.B
    $sum += $l; $sum2 += $l*$l; $n++
  } }
  $sm.Dispose()
  $mean = [math]::Round($sum/$n, 2)
  $sd = [math]::Round([math]::Sqrt([math]::Max(0, $sum2/$n - ($sum/$n)*($sum/$n))), 2)
  return @($mean, $sd)
}

function Save-BackFrame($srcFile, $tag) {
  $bmpDst = "$Dir\$tag`_back.bmp"
  Copy-Item $srcFile.FullName $bmpDst -Force
  $img = [System.Drawing.Image]::FromFile($bmpDst)
  $pngDst = "$Dir\$tag`_back.png"
  $img.Save($pngDst, [System.Drawing.Imaging.ImageFormat]::Png)
  $lum = Measure-Lum $img
  $w = $img.Width; $h = $img.Height
  $img.Dispose()
  Remove-Item $bmpDst -Force -ErrorAction SilentlyContinue
  return [pscustomobject]@{ frame=$srcFile.BaseName; file="$tag`_back.png"; w=$w; h=$h; meanL=$lum[0]; sdL=$lum[1] }
}

function Shoot($tag) {
  $out = & "$SCR\shot.ps1" -Out "$Dir\$tag`_screen.png" -NoForeground
  $meanL = $null; $sdL = $null
  if ($out -match 'meanL=([\d.]+) sdL=([\d.]+)') { $meanL = [double]$matches[1]; $sdL = [double]$matches[2] }
  return [pscustomobject]@{ file="$tag`_screen.png"; meanL=$meanL; sdL=$sdL; raw="$out" }
}

function Grab-Rest($tag) {
  $app = Read-Shared $APPLOG
  $lines = ($app -split "`n") | Select-Object -Last 30
  ($lines -join "`n") | Set-Content -LiteralPath "$Dir\$tag`_app.log" -Encoding utf8
  & "$SCR\zorder.ps1" -OutFile "$Dir\$tag`_zorder.txt" | Out-Null
}

function ClickBall($expect) {
  # real click on the ball; retry (and count) when the injected click did not reach the page
  for ($i = 1; $i -le 3; $i++) {
    $c = & "$SCR\ballinput.ps1" -X 2512 -Y 50
    $c = $c | ConvertFrom-Json
    Start-Sleep -Milliseconds 250
    $st = Talk "({ballMenu:S.ballMenu})"
    if ([bool]$st.ballMenu -eq [bool]$expect) {
      return [pscustomobject]@{ t0 = [long]$c.t0; at = $c.at; tries = $i }
    }
  }
  throw "ball click ineffective after 3 tries (expect ballMenu=$expect)"
}

function Reset-Ball {
  Talk "(function(){ S.ballMenu=false; render(); return 'reset'; })()" | Out-Null
  Start-Sleep -Milliseconds 300
}

function Remount {
  Talk "(async()=>{ const t=S.tabs[0]; if(t){ await videoUnmount(t.id); } await new Promise(r=>setTimeout(r,1500)); await startStreamFlow(false); return 'remounted'; })()" | Out-Null
}

# ---- session start ----
$t0 = NowMs
Reset-Ball
Get-ChildItem $DUMP -Filter 'back_*.bmp' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
if (-not $NoRemount) { Remount }
Start-Sleep -Milliseconds 3200
$stateBefore = Talk "({remote:S.remote,full:S.full,ballMenu:S.ballMenu})"
Talk "(function(){ window.__reclog=[]; window.__lastZ=null; return 'clog_reset'; })()" | Out-Null

# ---- wait for the pre-click window (back_118) so group A has a "last visible frame" ----
$fa = Wait-Back $WaitA 9
$ba = $null
if ($fa) { $ba = Save-BackFrame $fa $TagA }

# ---- click 1 -> group A (menu opens, overlay hides by design) ----
$ca = ClickBall $true
$tA = [long]$ca.t0
Start-Sleep -Milliseconds 900
$sa = Shoot $TagA
Grab-Rest $TagA
$ra = Talk "({ballMenu:S.ballMenu,full:S.full,reclog:window.__reclog})"

# ---- click 2 -> group B ----
$cb = ClickBall $false
$tB = [long]$cb.t0
Start-Sleep -Milliseconds 900
$sb = Shoot $TagB
Grab-Rest $TagB
$rb = Talk "({ballMenu:S.ballMenu,full:S.full,reclog:window.__reclog})"
$fb = Wait-Back $WaitB 10
$bb = $null
if ($fb) { $bb = Save-BackFrame $fb $TagB }

# ---- core log snapshot + calibration ----
$coreTxt = Read-Shared $CORE
$readAt = NowMs
$coreTxt | Set-Content -LiteralPath "$Dir\$TagA`_core.txt" -Encoding utf8
# calibration: last timestamped line's [t] vs the wall clock we read at
$lastT = $null
foreach ($ln in ($coreTxt -split "`n")) {
  if ($ln -match '^\[\s*(\d+\.\d+)\]') { $lastT = [double]$matches[1] }
}
$offsetMs = if ($lastT -ne $null) { $readAt - [int]($lastT * 1000) } else { $null }

# clean dump, keep only the two chosen frames
$keep = @($TagA, $TagB) | ForEach-Object { $_ }
Get-ChildItem $DUMP -Filter 'back_*.bmp' -ErrorAction SilentlyContinue | Where-Object {
  $_.BaseName -ne $fa.BaseName -and $_.BaseName -ne $fb.BaseName
} | Remove-Item -Force -ErrorAction SilentlyContinue

[pscustomobject]@{
  tagA = $TagA; tagB = $TagB
  tA = $tA; tB = $tB; atA = $ca.at; atB = $cb.at; triesA = $ca.tries; triesB = $cb.tries
  screenA = $sa.meanL; screenB = $sb.meanL
  backA = if ($ba) { "$($ba.frame) meanL=$($ba.meanL)" } else { 'MISSING' }
  backB = if ($bb) { "$($bb.frame) meanL=$($bb.meanL)" } else { 'MISSING' }
  ballMenuAfterA = $ra.ballMenu; ballMenuAfterB = $rb.ballMenu
  reclogA = ($ra.reclog | ConvertTo-Json -Compress -Depth 4)
  reclogB = ($rb.reclog | ConvertTo-Json -Compress -Depth 4)
  coreLastT = $lastT; coreOffsetMs = $offsetMs
  stateBefore = ($stateBefore | ConvertTo-Json -Compress)
} | ConvertTo-Json -Compress -Depth 5
