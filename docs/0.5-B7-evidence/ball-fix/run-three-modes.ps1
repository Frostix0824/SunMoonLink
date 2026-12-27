# 0.5-B7-4 验收 c：三态各一轮（无边框全屏 / 最大化 / 窗口态）
param(
  [string]$OutTsv = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball-fix\three-modes.tsv'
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
function Shoot($tag) {
  $out = & pwsh -File "$DIR\shot2.ps1" -Out "$DIR\$tag`_screen.png"
  if ($out -match 'meanL=([\d.]+) sdL=([\d.]+)') { return @([double]$matches[1], [double]$matches[2]) }
  return @($null, $null)
}
function LastRectcheck {
  if (-not (Test-Path $CORE)) { return 'MISSING' }
  try {
    $fs = [System.IO.File]::Open($CORE, 'Open', 'Read', 'ReadWrite')
    $sr = New-Object System.IO.StreamReader($fs); $t = $sr.ReadToEnd(); $sr.Dispose(); $fs.Dispose()
  } catch { return 'LOCKED' }
  $m = [regex]::Matches($t, '\[\s*[\d.]+\]\s*I rectcheck[^\r\n]*')
  if ($m.Count -eq 0) { return 'NONE' }
  return $m[$m.Count - 1].Value.Trim()
}
function ChromeHidden {
  # 浮层窗是否还在 z 序里（隐藏窗不在 EnumWindows 可见列表）
  $z = & pwsh -File "$SCR\zorder.ps1"
  return -not ($z -match '全屏浮层')
}

$script:rows = @("mode`tS_full`tdisp`tisMax`twinSize`trballDisplay`tchromeWinGone`tmeanL`tsdL`tclickAt`tballMenuAfterClick`tlastRectcheck")

function Probe($mode, $id) {
  $s = Talk "(async()=>{ const b=document.querySelector('.rball'); const m=await window.sunmoon.win.isMaximized(); return { full:S.full, disp:S.rd.dispMode, max:m, w:innerWidth, h:innerHeight, rball: b? getComputedStyle(b).display : 'none-el', remote:S.remote, ballMenu:S.ballMenu }; })()"
  Talk "(function(){ S.ballMenu=false; render(); return 1; })()" | Out-Null
  Start-Sleep -Milliseconds 400
  & pwsh -File "$SCR\ballinput.ps1" -X 2512 -Y 50 | Out-Null
  Start-Sleep -Milliseconds 520
  $after = Talk "({ballMenu:S.ballMenu})"
  $lu = Shoot ("mode_" + $id)
  $rc = LastRectcheck
  $cg = ChromeHidden
  $script:rows += ("{0}`t{1}`t{2}`t{3}`t{4}x{5}`t{6}`t{7}`t{8}`t{9}`t{10}`t{11}`t{12}" -f `
    $mode, $s.full, $s.disp, $s.max, $s.w, $s.h, $s.rball, $cg, $lu[0], $lu[1], '2512,50', $after.ballMenu, $rc)
  Write-Output ("mode={0} full={1} disp={2} isMax={3} win={4}x{5} rball={6} chromeWinGone={7} meanL={8} ballMenu={9}" -f $mode, $s.full, $s.disp, $s.max, $s.w, $s.h, $s.rball, $cg, $lu[0], $after.ballMenu)
  Write-Output ("  rectcheck: " + $rc)
}

# A: 无边框全屏
$isFull = Talk "({full:S.full, disp:S.rd.dispMode})"
if (-not $isFull.full) {
  Talk "(async()=>{ await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,1600)); return 1; })()" | Out-Null
}
Start-Sleep -Milliseconds 900
Probe '无边框全屏' 'borderless'

# B: 最大化（dispMode=窗口 + 主窗最大化）
Talk "(async()=>{ await setDispMode('窗口'); await new Promise(r=>setTimeout(r,900)); const m = await window.sunmoon.win.isMaximized(); if(!m) await window.sunmoon.win.toggleMaximize(); await new Promise(r=>setTimeout(r,1500)); return 1; })()" | Out-Null
Start-Sleep -Milliseconds 1500
Probe '最大化' 'maximized'

# C: 窗口态
Talk "(async()=>{ const m = await window.sunmoon.win.isMaximized(); if(m) await window.sunmoon.win.toggleMaximize(); await new Promise(r=>setTimeout(r,1400)); return 1; })()" | Out-Null
Start-Sleep -Milliseconds 1400
Probe '窗口态' 'window'

$script:rows | Set-Content -LiteralPath $OutTsv -Encoding utf8
Write-Output ("tsv -> " + $OutTsv)
