# 0.5-B7-4 验收 a：20 次点球闭环（开菜单 / 关菜单各一张系统级抓屏 + 亮度读数）
# 用法： pwsh -File run-ballfix.ps1 -Rounds 20 -OutTsv <路径.tsv>
param(
  [int]$Rounds = 20,
  [string]$OutTsv = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball-fix\loop20.tsv',
  [int]$BallX = 2512,
  [int]$BallY = 50
)
$ErrorActionPreference = 'Stop'
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$DIR  = "$ROOT\docs\0.5-B7-evidence\ball-fix"
$CORE = "$ROOT\core\build\stream-ui.tab1.log"

function Talk($expr) {
  $raw = & node "$DIR\cdp2.js" eval $expr
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $expr" }
  return ($raw | ConvertFrom-Json)
}
function Rect0x0Count {
  if (-not (Test-Path $CORE)) { return -1 }
  try {
    $fs = [System.IO.File]::Open($CORE, 'Open', 'Read', 'ReadWrite')
    $sr = New-Object System.IO.StreamReader($fs)
    $txt = $sr.ReadToEnd(); $sr.Dispose(); $fs.Dispose()
  } catch { return -1 }
  return ([regex]::Matches($txt, 'rect 0x0 -> overlay hidden by request')).Count
}
function Shoot($tag) {
  $out = & pwsh -File "$SCR\shot.ps1" -Out "$DIR\$tag`_screen.png" -NoForeground
  $meanL = $null; $sdL = $null
  if ($out -match 'meanL=([\d.]+) sdL=([\d.]+)') { $meanL = [double]$matches[1]; $sdL = [double]$matches[2] }
  return @($meanL, $sdL)
}
function ClickBall($expect, $tagPrefix, $idx, $phase) {
  for ($i = 1; $i -le 4; $i++) {
    $c = & pwsh -File "$SCR\ballinput.ps1" -X $BallX -Y $BallY
    $c = $c | ConvertFrom-Json
    Start-Sleep -Milliseconds 320
    $st = Talk "({ballMenu:S.ballMenu})"
    if ([bool]$st.ballMenu -eq [bool]$expect) { return @($c.t0, $i) }
  }
  throw "ball click ineffective at round $idx $phase (expect ballMenu=$expect)"
}

$rows = @()
$rows += "idx`topen_t0`topen_tries`topn_meanL`topn_sdL`topn_ballMenu`tclose_t0`tclose_tries`tcl_meanL`tcl_sdL`tcl_ballMenu`trect0x0_total`tfull"
$base0x0 = Rect0x0Count

for ($n = 1; $n -le $Rounds; $n++) {
  $pre = Talk "({ballMenu:S.ballMenu, full:S.full, remote:S.remote})"
  if ($pre.ballMenu) { Talk "(function(){ S.ballMenu=false; render(); return 1; })()" | Out-Null; Start-Sleep -Milliseconds 400 }

  # 开菜单
  $op = ClickBall $true ("loop{0:D2}" -f $n) $n 'open'
  Start-Sleep -Milliseconds 520
  $mo = Shoot ("loop{0:D2}open" -f $n)
  $stO = Talk "({ballMenu:S.ballMenu, full:S.full, menu:S.menu})"

  # 关菜单
  $cl = ClickBall $false ("loop{0:D2}" -f $n) $n 'close'
  Start-Sleep -Milliseconds 520
  $mc = Shoot ("loop{0:D2}close" -f $n)
  $stC = Talk "({ballMenu:S.ballMenu, menu:S.menu})"

  $r0 = Rect0x0Count
  $rows += ("{0}`t{1}`t{2}`t{3}`t{4}`t{5}`t{6}`t{7}`t{8}`t{9}`t{10}`t{11}`t{12}" -f `
    $n, $op[0], $op[1], $mo[0], $mo[1], $stO.ballMenu, $cl[0], $cl[1], $mc[0], $mc[1], $stC.ballMenu, $r0, $stO.full)
  Write-Output ("round {0}: open meanL={1} close meanL={2} rect0x0={3}" -f $n, $mo[0], $mc[0], $r0)
  if ($stC.ballMenu -ne $false) { throw ("round {0}: menu did not close" -f $n) }
  Start-Sleep -Milliseconds 220
}

$rows | Set-Content -LiteralPath $OutTsv -Encoding utf8
Write-Output ("base rect0x0 at start = {0}" -f $base0x0)
Write-Output ("tsv -> {0}" -f $OutTsv)
