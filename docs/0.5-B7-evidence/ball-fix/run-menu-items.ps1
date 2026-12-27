# 0.5-B7-4 验收 d：5 个球菜单项逐项点到 → 对应面板打开 → 复位（无残留窗口/无穿透错乱）
param(
  [string]$OutTsv = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball-fix\menu-items.tsv'
)
$ErrorActionPreference = 'Stop'
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$DIR  = "$ROOT\docs\0.5-B7-evidence\ball-fix"

function Talk($expr) {
  $raw = & node "$DIR\cdp2.js" eval $expr
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $expr" }
  return ($raw | ConvertFrom-Json)
}
function Shoot($tag) {
  $out = & pwsh -File "$SCR\shot.ps1" -Out "$DIR\$tag`_screen.png" -NoForeground
  if ($out -match 'meanL=([\d.]+) sdL=([\d.]+)') { return @([double]$matches[1], [double]$matches[2]) }
  return @($null, $null)
}
function Reset-All {
  Talk "(function(){ S.menu=null; S.menu2=null; S.ballMenu=false; renderMenu(); render(); return 1; })()" | Out-Null
  Start-Sleep -Milliseconds 700
}

# 菜单 5 项在球下方竖排：菜单 left=2442 top=82 padding=6 项高 32 gap 4 → 中心 x=2489
$items = @(
  @{ m = 'quality'; label = '画质'; y = 104 },
  @{ m = 'win';     label = '窗口'; y = 140 },
  @{ m = 'audio';   label = '音频'; y = 176 },
  @{ m = 'periph';  label = '外设'; y = 212 },
  @{ m = 'tools';   label = '功能'; y = 248 }
)

$rows = @("item`tlabel`tmenu_after`tballMenu_after`topened`tpanel_rect`tmeanL`tsdL`tmenu_win_visible`tleftover_menuWin")
foreach ($it in $items) {
  Reset-All
  # 开菜单
  & pwsh -File "$SCR\ballinput.ps1" -X 2512 -Y 50 | Out-Null
  Start-Sleep -Milliseconds 420
  $st0 = Talk "({ballMenu:S.ballMenu})"
  if (-not $st0.ballMenu) { throw ("menu not open before picking " + $it.m) }
  # 点菜单项
  & pwsh -File "$SCR\ballinput.ps1" -X 2489 -Y $it.y | Out-Null
  Start-Sleep -Milliseconds 800
  $st = Talk "(function(){ const p=document.querySelector('.menu2, #menuPanel, .m2panel'); return { menu:S.menu, menu2:S.menu2, ballMenu:S.ballMenu, panels: [...document.querySelectorAll('.m2p, .menuPanel, .m2panel')].filter(e=>e.offsetParent).length }; })()"
  $cm = & node "$DIR\cdp2.js" eval "(function(){ const m=document.getElementById('cmenu'); return { show:m.classList.contains('show') }; })()" chrome.html
  $lu = Shoot ("item_" + $it.m)
  $rows += ("{0}`t{1}`t{2}`t{3}`t{4}`t{5}`t{6}`t{7}`t{8}`t{9}" -f `
    $it.m, $it.label, $st.menu, $st.ballMenu, ($st.menu -eq $it.m), ($st.panels), $lu[0], $lu[1], ($cm.show), 'n/a')
  Write-Output ("item {0}: menu={1} ballMenu={2} meanL={3}" -f $it.m, $st.menu, $st.ballMenu, $lu[0])
}
Reset-All
$rows | Set-Content -LiteralPath $OutTsv -Encoding utf8
Write-Output ("tsv -> " + $OutTsv)
