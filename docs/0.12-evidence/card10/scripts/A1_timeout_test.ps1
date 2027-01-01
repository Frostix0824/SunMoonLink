param([int]$TabId = 2, [int]$WaitAfterMs = 27000)
# 卡10 任务A-1 尾巴1：超时场景（被控端 /cancel 端口不通）——关标签触发 releaseHost，10 秒定时器应只写一条 timeout 行、之后不再补写。
$ErrorActionPreference = 'Stop'
$c = 'D:\dev\SunMoonLink\docs\0.12-evidence\card10'
$log = Join-Path $env:APPDATA 'SunMoonLink\core-build\t07-render.log'
$ruleName = 'SML-CARD10-BLOCK-A-47984'
$events = New-Object System.Collections.Generic.List[string]
function Ev([string]$m){ $events.Add(("{0} {1}" -f (Get-Date -Format 'HH:mm:ss.fff'), $m)); Write-Host $m }
$orig = Get-NetFirewallProfile | ForEach-Object { "$($_.Name)=$($_.Enabled)" }
Ev ("origFirewall: " + ($orig -join ', '))
try {
  Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True
  New-NetFirewallRule -DisplayName $ruleName -Direction Outbound -Action Block -Protocol TCP -RemoteAddress 192.168.31.178 -RemotePort 47984 -Profile Any | Out-Null
  $r = Get-NetFirewallRule -DisplayName $ruleName
  Ev ("rule added: $($r.DisplayName) enabled=$($r.Enabled) action=$($r.Action)")
  Ev ("fwAfterEnable: " + ((Get-NetFirewallProfile | ForEach-Object { "$($_.Name)=$($_.Enabled)" }) -join ', '))
  $len0 = (Get-Item $log).Length
  Ev ("t07 size before close=$len0")
  $t0 = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  $res = & node (Join-Path $c 'scripts\cdp_eval.js') main (Join-Path $c 'scripts\expr_close2.js') 2>&1 | Out-String
  Ev ("close click -> " + $res.Trim())
  $tClose = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  Ev ("closeWallMs=$tClose")
  Start-Sleep -Milliseconds $WaitAfterMs
  $tEnd = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  Ev ("waited ms=$($tEnd-$tClose) (until " + (Get-Date -Format 'HH:mm:ss.fff') + ")")
  $lines = Get-Content $log -Encoding UTF8 | Where-Object { $_ -match '^2027-01-01T13:' }
  # 取关闭时刻之后的 release 行（按 t07 内 UTC 时间粗筛：>= 关闭时间戳前 2s）
  $cut = ([DateTimeOffset]::FromUnixTimeMilliseconds($tClose).UtcDateTime).AddSeconds(-2).ToString('yyyy-MM-ddTHH:mm:ss')
  $new = $lines | Where-Object { $_ -ge $cut -and $_ -match 'release\(192\.168\.31\.178\)' }
  $new | Set-Content -LiteralPath (Join-Path $c 'logs\A1_timeout_t07_release_lines.txt') -Encoding UTF8
  Ev ("release lines (exit|timeout 终态) = " + (($new | Where-Object { $_ -match 'exit=|timeout=' }) -join ' || '))
  Ev ("timeout line count = " + (($new | Where-Object { $_ -match 'timeout=' }).Count))
  Ev ("exit line count = " + (($new | Where-Object { $_ -match 'exit=' }).Count))
} finally {
  Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled False
  Ev ("restored firewall: " + ((Get-NetFirewallProfile | ForEach-Object { "$($_.Name)=$($_.Enabled)" }) -join ', ') + " rulesLeft=" + @(Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue).Count)
  $events | Set-Content -LiteralPath (Join-Path $c 'logs\A1_timeout_events.log') -Encoding UTF8
}
