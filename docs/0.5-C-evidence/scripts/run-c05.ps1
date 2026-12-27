# 0.5-C 四项回归：单场运行器（CDP 驱动渲染层真实入口，不改产品代码）
# 用法：
#   powershell -File run-c05.ps1 -Tag s1 -Res follow -Fps follow -Codec hevc -Secs 25
#   -Res: follow | 1080P | 2K ...     -Fps: follow | '60 帧'
#   -Codec: auto | av1 | hevc | h264
param(
  [Parameter(Mandatory=$true)][string]$Tag,
  [string]$Res = 'follow',
  [string]$Fps = 'follow',
  [string]$Codec = 'hevc',
  [int]$Secs = 25
)
$ErrorActionPreference = 'Stop'
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$OUT  = "$ROOT\docs\0.5-C-evidence"
New-Item -ItemType Directory -Force -Path $OUT | Out-Null
$CORE = "$ROOT\core\build\stream-ui.tab1.log"
$DEV  = 'dev_1798293660603_0'

function Talk($e) {
  $raw = & node "$SCR\cdp.js" eval $e
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $e" }
  $o = $raw | ConvertFrom-Json
  if ($o -is [string] -and $o -match '^[\[\{]') { $o = $o | ConvertFrom-Json }
  return $o
}
function ReadFrom($off) {
  if (-not (Test-Path $CORE)) { return '' }
  $fs = [System.IO.File]::Open($CORE, 'Open', 'Read', 'ReadWrite')
  try {
    if ($off -gt 0 -and $off -lt $fs.Length) { $fs.Seek($off, 'Begin') | Out-Null }
    $sr = New-Object System.IO.StreamReader($fs)
    $t = $sr.ReadToEnd(); $sr.Dispose(); return $t
  } finally { $fs.Dispose() }
}

$resVal = if ($Res -eq 'follow') { '跟随被控端' } else { $Res }
$fpsVal = if ($Fps -eq 'follow') { '跟随被控端' } else { $Fps }

# 0 停上一场
Talk "(async()=>{ for(const t of (S.tabs||[]).slice()){ try{ await videoUnmount(t.id); }catch(e){} } await new Promise(r=>setTimeout(r,1800)); return {tabs:(S.tabs||[]).length}; })()" | Out-Null

# 1 设档 + 挂 toast 观察器（记录界面提示出现次数与文案）
$set = Talk "(function(){ S.codecMode='$Codec'; S.opts.bps='自动'; setStreamPref('$DEV','res','$resVal'); setStreamPref('$DEV','fps','$fpsVal'); S.mode='physical'; S.screens=[0]; window.__hits=[]; if(window.__obs){ window.__obs.disconnect(); } window.__obs=new MutationObserver(()=>{ const t=document.getElementById('toast'); if(t&&t.textContent){ const a=window.__hits; const last=a[a.length-1]; if(!last||last.m!==t.textContent||(Date.now()-last.t)>1500){ a.push({m:t.textContent,t:Date.now()}); } } }); window.__obs.observe(document.body,{subtree:true,childList:true,characterData:true}); return {req: videoRequestOptions(DEVICES['$DEV']), pref:S.streamPrefs['$DEV'], codec:S.codecMode, bps:S.opts.bps}; })()"
Talk "(async()=>{ await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,800)); return S.rd.dispMode; })()" | Out-Null

# core 日志每场会被重建（会话开始即清空），按字节偏移读会截断首段，故改成开场前把旧文件挪走，读整份新文件
if (Test-Path $CORE) { Move-Item -Force -LiteralPath $CORE -Destination "$CORE.prev" }
$off = 0
$t0 = (Get-Date)
Talk "(async()=>{ await startStreamFlow(false); return 'started'; })()" | Out-Null
Start-Sleep -Seconds $Secs
$sw = Talk "({remote:S.remote, full:S.full, active:S.active, hits:(window.__hits||[]), inner:[innerWidth,innerHeight], scr:[screen.width,screen.height]})"

$txt = ReadFrom $off
$txt | Set-Content -LiteralPath "$OUT\$Tag`_core.log" -Encoding utf8
$lines = ($txt -split "`n")
$vstat = $lines | Where-Object { $_ -match 'VSTAT' }
$vstat -join "`n" | Set-Content -LiteralPath "$OUT\$Tag`_vstat.txt" -Encoding utf8
$key = $lines | Where-Object { $_ -match 'FOLLOW display mode|FOLLOW no host mode|CODEC precheck|协商结果|主机 : ' }

[pscustomobject]@{
  tag = $Tag; res = $Res; fps = $Fps; codec = $Codec; secs = $Secs
  startedAt = $t0.ToString('HH:mm:ss')
  req = ($set.req | ConvertTo-Json -Compress)
  pref = ($set.pref | ConvertTo-Json -Compress)
  state = ($sw | ConvertTo-Json -Compress)
  hits = ($sw.hits | ConvertTo-Json -Compress)
  keyLines = ($key -join "`n")
  vstatCount = $vstat.Count
  vstatTail = (($vstat | Select-Object -Last 4) -join "`n")
} | ConvertTo-Json -Depth 6
