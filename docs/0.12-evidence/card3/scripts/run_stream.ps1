Set-Location D:\dev\SunMoonLink
$out = "D:\dev\SunMoonLink\docs\0.12-evidence\card3\logs"
$c3 = "D:\dev\SunMoonLink\docs\0.12-evidence\card3\scripts\c3.js"
$coreLog = "D:\dev\SunMoonLink\core\build\stream-ui.tab1.log"
$res = @()
$coreLogLines = @()
foreach($t in 100,125,150,175,100){
  $null = node $c3 eval main "(()=>{S.opts.scale=$t;appliedScale=0;applyScale(true);return 'ok'})()"
  Start-Sleep -Milliseconds 2200
  $probe = @'
JSON.stringify((()=>{const R=s=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:+b.width.toFixed(3),h:+b.height.toFixed(3),bottom:+b.bottom.toFixed(3)};};const el=document.querySelector('#videoSlots .vslot');const rt=document.querySelector('#remote .rtop');const rtb=rt?rt.getBoundingClientRect():null;return {innerW:innerWidth,innerH:innerHeight,dpr:devicePixelRatio,tbar:R('.tbar'),tabs:R('.tabs'),rtop:rtb?{y:rtb.y,h:+rtb.height.toFixed(3),bottom:+rtb.bottom.toFixed(3)}:null,rtopCss:rt?getComputedStyle(rt).height:null,vslot:R('#videoSlots .vslot'),topInset:chromeTopInset(),rect:el?rectOfEl(el):null,winClass:document.querySelector('.win').className};})())
'@
  $m = (node $c3 eval main $probe) | ConvertFrom-Json
  $coreSeg = @()
  if(Test-Path $coreLog){
    $cur = Select-String -Path $coreLog -Pattern "画幅映射|rectcheck|ipc rect" | Select-Object -Last 12
    $coreSeg = $cur | ForEach-Object { $_.Line }
  }
  $shot = & "D:\dev\SunMoonLink\docs\0.12-evidence\card3\scripts\shot_client.ps1" -Out (Join-Path $out "os_tier$t.png")
  $entry = [pscustomobject]@{ tier=$t; probe=$m; shot="$shot"; coreTail=$coreSeg }
  $res += $entry
  $coreLogLines += "===== tier $t (dpr=$($m.dpr)) ====="
  $coreLogLines += $coreSeg
}
$res | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $out "stream_tier_readings.json") -Encoding utf8
$coreLogLines | Set-Content -LiteralPath (Join-Path $out "core_frame_map_by_tier.txt") -Encoding utf8
"done"

