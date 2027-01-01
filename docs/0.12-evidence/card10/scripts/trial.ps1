param([string]$Id, [string]$Rule, [string]$Val, [int]$Sec=13, [int]$At=1500, [int]$CapLead=1800, [int]$NoCap=0)
$ErrorActionPreference='Stop'
$root = 'D:\dev\SunMoonLink\docs\0.12-evidence\card8'
$tdir = Join-Path $root "logs\trials\$Id"
New-Item -ItemType Directory -Force $tdir | Out-Null
$framesDir = Join-Path $tdir 'frames'
if(Test-Path $framesDir){ Remove-Item $framesDir -Recurse -Force }
$trigFile = Join-Path $tdir 'trigger.js'
$escVal = $Val
$expr = @"
(async()=>{ const s=document.querySelector('select[data-qpref="fps"]'); if(!s) return JSON.stringify({err:'no fps select'}); const before=s.value; const opts=[...s.options].map(o=>({v:o.value,t:o.textContent,dis:o.disabled,sel:o.selected})); s.value='$escVal'; const ok=s.value==='$escVal'; s.dispatchEvent(new Event('change',{bubbles:true})); return JSON.stringify({type:'fps',id:'$Id',rule:'$Rule',want:'$escVal',before,after:s.value,ok,opts,t0:Date.now(),t0iso:new Date().toISOString()}); })()
"@
[System.IO.File]::WriteAllText($trigFile, $expr, (New-Object System.Text.UTF8Encoding($false)))

$open = node cdp_eval.js main expr_open_quality.js
node cdp_eval.js menu expr_read_menu.js (Join-Path $tdir 'menu_before.json') | Out-Null

$capOut = Join-Path $tdir 'cap.out'
$capCsv = Join-Path $tdir 'cap.csv'
$p = $null
if($NoCap -eq 0){
  $p = Start-Process pwsh -ArgumentList '-NoProfile','-File','cap.ps1','-Sec',"$Sec",'-IntervalMs','200','-OutCsv',$capCsv,'-FramesDir',$framesDir,'-FrameW','360' -WorkingDirectory (Join-Path $root 'scripts') -PassThru -WindowStyle Hidden -RedirectStandardOutput $capOut
}
Start-Sleep -Milliseconds $CapLead
node poll_status.js --ms ($Sec*1000) --at $At --page menu --trigger $trigFile --out (Join-Path $tdir 'poll.jsonl') | Out-Null
if($p){ $p.WaitForExit(($Sec+8)*1000) | Out-Null; if(-not $p.HasExited){ $p.Kill() } }
Start-Sleep -Milliseconds 300
node cdp_eval.js main expr_status2.js (Join-Path $tdir 'status_after.json') | Out-Null
node cdp_eval.js main expr_open_quality.js | Out-Null
node cdp_eval.js menu expr_read_menu.js (Join-Path $tdir 'menu_after.json') | Out-Null
$shot = Join-Path $root ("screens\D_" + $Id + ".png")
& (Join-Path $root 'scripts\ui.ps1') shot -Out $shot | Out-Null
& (Join-Path $root 'scripts\shrink.ps1') -In $shot -Out (Join-Path $root ("logs\D_" + $Id + "_small.jpg")) -MaxW 1500 | Out-Null
"=== TRIAL $Id rule=$Rule val=$Val open=$open"
if($NoCap -eq 0){ if(Test-Path $capOut){ Get-Content $capOut } }
"--- poll lines (key) ---"
Get-Content (Join-Path $tdir 'poll.jsonl') | Select-Object -First 3
"--- status_after ---"
Get-Content (Join-Path $tdir 'status_after.json') -Raw
