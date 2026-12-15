param(
  [string]$EvidenceDir = 'D:\dev\SunMoonLink\docs\0.3-42-evidence\v7',
  [string]$Tag = 'v1-extend-watchdog',
  [int]$Width = 2560,
  [int]$Height = 1440,
  [int]$Hz = 60,
  [int]$ExtraSeconds = 10
)
$ErrorActionPreference = 'Stop'
$scriptDir = 'D:\dev\SunMoonLink\tools\vdd-dryrun'
$out = Join-Path $EvidenceDir ("{0}-{1}.txt" -f $Tag, (Get-Date -Format 'yyyyMMdd-HHmmss'))
function Log([string]$s) { $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $s; Write-Host $line; Add-Content -LiteralPath $out -Value $line -Encoding utf8 }
function Call([string]$p, [string]$m = 'GET', [string]$b = '') {
Log ("CMD> host-call.ps1 -Path $p -Method $m -Body '$b'")
  $r = & (Join-Path $scriptDir 'host-call.ps1') -Path $p -Method $m -Body $b
Log ("RES< $r")
  return $r
}
function Snap([string]$why) {
Log ("SNAPSHOT（$why）=")
  $p = 'C:\ProgramData\SunMoonLink\VddAssistant\session-snapshot.txt'
  if (Test-Path $p) { $t = Get-Content -LiteralPath $p -Raw; Write-Output $t; Add-Content -LiteralPath $out -Value $t -Encoding utf8 } else { W '（快照文件不存在）' }
}
Log "=== V1/V2/V3：extend 真会话 arm 看门狗，不 confirm，等 90s 自动恢复 ==="
Log ("host 版本：" + (Get-Item 'C:\Program Files\SunMoonLink\Sunshine.exe').Length + " B / " + (Get-Item 'C:\Program Files\SunMoonLink\Sunshine.exe').LastWriteTime)
Log ("助手版本：" + (Get-Item 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe').Length + " B / " + (Get-Item 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe').LastWriteTime)
Log ("vdd_confirm_timeout_sec 是否在 conf 里：" + ((Select-String -Path 'C:\Program Files\SunMoonLink\config\sunshine.conf' -Pattern 'vdd_confirm_timeout_sec' -Quiet) ? '在（不许调短，这里要为空）' : '不在（走默认 90）'))
$body = "{""mode"":""extend"",""width"":$Width,""height"":$Height,""hz"":$Hz}"
Call '/sml/vdd/prepare' 'POST' $body | Out-Null
Snap 'prepare 之后（V2：不许有 DISPLAY3/4）'
Call '/sml/vdd/status' | Out-Null

$start = Get-Date
for ($i = 1; $i -le 13; $i++) {
  Start-Sleep -Seconds 10
  $el = [int]((Get-Date) - $start).TotalSeconds
Log "--- t+$el s ---"
  Call '/sml/vdd/status' | Out-Null
  if ($el -ge 105) { break }
}
Start-Sleep -Seconds $ExtraSeconds
Log '--- 收尾复核 ---'
Call '/sml/vdd/status' | Out-Null
Log 'D U M P>'
$dump = & 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe' --in-session dump 2>&1 | Out-String
Write-Output $dump; Add-Content -LiteralPath $out -Value $dump -Encoding utf8
Snap '恢复之后（V3：at 刷新、lastEnd=clean、screens_total=2）'
Log 'needs-manual 是否存在：' 
Log ((Test-Path 'C:\ProgramData\SunMoonLink\VddAssistant\needs-manual.txt') ? '存在（不应该）' : '不存在')
Log '=== host 日志（VDD 相关，末 60 行）==='
$log = Get-Content 'C:\Program Files\SunMoonLink\config\sunshine.log' -Tail 400 | Select-String -Pattern '\[VDD\]|SmlVdd' | Select-Object -Last 60
($log | ForEach-Object { $_.Line }) | ForEach-Object { Write-Output $_; Add-Content -LiteralPath $out -Value $_ -Encoding utf8 }
Log ("证据文件：" + $out)


