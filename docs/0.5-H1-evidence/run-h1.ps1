param(
  [Parameter(Mandatory=$true)][string]$Tag,
  [Parameter(Mandatory=$true)][string]$FpsKey,
  [int]$Secs = 50,
  [string]$Bps = '80 Mbps',
  [string]$Res = '2K'
)
$ErrorActionPreference = 'Stop'
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$DIR  = "$ROOT\docs\0.5-H1-evidence"
New-Item -ItemType Directory -Force -Path $DIR | Out-Null
$CORE = "$ROOT\core\build\stream-ui.tab1.log"
$DEV  = 'dev_1798293660603_0'

function Talk($e) {
  $raw = & node "$SCR\cdp.js" eval $e
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed: $e" }
  $o = $raw | ConvertFrom-Json
  if ($o -is [string] -and $o -match '^[\[\{]') { $o = $o | ConvertFrom-Json }
  return $o
}
function CoreOff { if (Test-Path $CORE) { (Get-Item $CORE).Length } else { 0 } }
function ReadFrom($off) {
  if (-not (Test-Path $CORE)) { return '' }
  $len = (Get-Item $CORE).Length
  if ($len -lt $off) { $off = 0 }
  $fs = [System.IO.File]::Open($CORE, 'Open', 'Read', 'ReadWrite')
  try {
    if ($off -gt 0 -and $off -lt $fs.Length) { $fs.Seek($off, 'Begin') | Out-Null }
    $sr = New-Object System.IO.StreamReader($fs)
    $t = $sr.ReadToEnd(); $sr.Dispose(); return $t
  } finally { $fs.Dispose() }
}

# 0 停上一场
Talk "(async()=>{ for(const t of (S.tabs||[]).slice()){ try{ await videoUnmount(t.id); }catch(e){} } await new Promise(r=>setTimeout(r,1800)); return {tabs:(S.tabs||[]).length, remote:S.remote}; })()" | Out-Null

# 1 设档（分辨率/帧率走 setStreamPref 单独设，码率走界面同名入口 S.opts.bps）
#    Bps 传纯数字（如 120）＝ 走界面「自定义…」档，按用户填的 Mbps 原值透传；传 '80 Mbps' 这类就是固定档
if ($Bps -match '^\d+$') { $bpsJs = "S.opts.bps=BPS_CUSTOM; S.opts.bpsCustom=$Bps;" } else { $bpsJs = "S.opts.bps='$Bps';" }
$set = Talk "(function(){ S.codecMode='hevc'; $bpsJs setStreamPref('$DEV','res','$Res'); setStreamPref('$DEV','fps','$FpsKey'); S.mode='physical'; S.screens=[0]; return {req: videoRequestOptions(DEVICES['$DEV']), bps:S.opts.bps, bpsCustom:S.opts.bpsCustom, pref:S.streamPrefs['$DEV']}; })()"
Talk "(async()=>{ await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,800)); return S.rd.dispMode; })()" | Out-Null

$off = CoreOff
$t0 = (Get-Date)
Talk "(async()=>{ await startStreamFlow(false); return 'started'; })()" | Out-Null
Start-Sleep -Seconds $Secs
$sw = Talk "({remote:S.remote, full:S.full, active:S.active})"
$txt = ReadFrom $off
$txt | Set-Content -LiteralPath "$DIR\core-$Tag.txt" -Encoding utf8
$lines = ($txt -split "`n")
$vstat = $lines | Where-Object { $_ -match 'VSTAT' }
$vstat -join "`n" | Set-Content -LiteralPath "$DIR\$Tag.vstat.txt" -Encoding utf8
$headLine = $lines | Where-Object { $_ -match 'smcore T0' } | Select-Object -First 1
$bpsLine = $lines | Where-Object { $_ -match '发往主机的值|主机侧预期' } | Select-Object -First 2
$recvTail = $lines | Where-Object { $_ -match 'recv: lastPktAgo' } | Select-Object -Last 3
[pscustomobject]@{
  tag = $Tag; fpsKey = $FpsKey; res = $Res; bps = $Bps
  startedAt = $t0.ToString('HH:mm:ss'); secs = $Secs
  req = ($set.req | ConvertTo-Json -Compress)
  pref = ($set.pref | ConvertTo-Json -Compress)
  state = ($sw | ConvertTo-Json -Compress)
  head = $headLine
  bpsNote = ($bpsLine -join ' | ')
  vstatCount = $vstat.Count
  vstat = ($vstat -join "`n")
  recvTail = ($recvTail -join ' | ')
} | ConvertTo-Json -Compress -Depth 5
