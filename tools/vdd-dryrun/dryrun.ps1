<#
  0.3-42 黑屏兜底演练脚本（入库件，别只在临时目录里跑）

  目的：把 T04 的三条兜底（host 看门狗 / 助手硬上限 / 交互会话热键）和 T03 的资格闸门
        做成可重复、留原文的演练，不需要人工掐表。

  两种跑法：
    1) 助手侧（不需要配对证书，任何一台装了 SMLVddAssistant 的机器都能跑）
         .\dryrun.ps1 -Case deadline              # arm 90|40，等它自己到期恢复
         .\dryrun.ps1 -Case heartbeat -Seconds 130
         .\dryrun.ps1 -Case gate                  # check_session + set_topology only
         .\dryrun.ps1 -Case snapshot              # T01 全屏集合快照
         .\dryrun.ps1 -Case hotkey                # 需人工到被控桌面按 Ctrl+Alt+Shift+F
    2) host 侧（要配对证书；pfx 由 client.crt/client.key 导出，注意 pfx 含私钥，不许入库）
         .\dryrun.ps1 -Case watchdog -HostBase https://127.0.0.1:47984 -Pfx .\client.pfx -PfxPass ***

  证据一律落 docs\0.3-42-evidence\dryrun\<case>-<时间戳>.txt，只认原文。
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('deadline', 'heartbeat', 'gate', 'snapshot', 'hotkey', 'watchdog')][string]$Case,
  [int]$Seconds = 130,
  [string]$HostBase = '',
  [string]$Pfx = '',
  [string]$PfxPass = '',
  [int]$ConfirmSec = 90,
  [string]$EvidenceDir = ''
)

$ErrorActionPreference = 'Stop'
$root = 'C:\ProgramData\SunMoonLink\VddAssistant'
$logFile = Join-Path $root 'assistant.log'
$snapshotFile = Join-Path $root 'session-snapshot.txt'
$assistantExe = Join-Path (Split-Path $PSScriptRoot -Parent) 'vdd-assistant\VddAssistant.exe'
if (-not $EvidenceDir) {
  $repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
  $EvidenceDir = Join-Path $repoRoot 'docs\0.3-42-evidence\dryrun'
}
New-Item -ItemType Directory -Force -Path $EvidenceDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outFile = Join-Path $EvidenceDir "$Case-$stamp.txt"

$lines = New-Object System.Collections.Generic.List[string]
function Say([string]$text) { $script:lines.Add($text); Write-Host $text }

function Pipe-Call([string]$cmd, [string]$extra = '') {
  $tok = (Get-Content (Join-Path $root 'pipe.token') -Raw).Trim()
  $msg = if ($extra) { "$cmd|$tok|$extra" } else { "$cmd|$tok" }
  $pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'SunMoonLink.VddAssistant', [System.IO.Pipes.PipeDirection]::InOut)
  $pipe.Connect(3000)
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $sw = New-Object System.IO.StreamWriter($pipe, $utf8, 4096, $true)
  $sw.AutoFlush = $true
  try { $sw.Write($msg); $pipe.Flush(); $pipe.WaitForPipeDrain() } catch { }
  $sr = New-Object System.IO.StreamReader($pipe, $utf8, $false, 4096, $true)
  $reply = ''
  try { $reply = $sr.ReadToEnd().Trim() } catch { }
  try { $sw.Dispose() } catch { }
  try { $sr.Dispose() } catch { }
  try { $pipe.Dispose() } catch { }
  return $reply
}

function Host-Call([string]$path, [string]$method = 'GET', [string]$body = '') {
  if (-not $HostBase -or -not $Pfx) { throw 'host 侧演练需要 -HostBase 与 -Pfx（配对证书 pfx）' }
  $cargs = @('-sS', '-k', '--cert-type', 'P12', '--cert', $Pfx, '--pass', $PfxPass, '-X', $method)
  if ($body) { $cargs += @('-H', 'Content-Type: application/json', '-d', $body) }
  $cargs += ($HostBase + $path)
  return (& curl.exe @cargs | Out-String).Trim()
}

function Screens-Attached {
  $dump = & $assistantExe --in-session dump 2>$null
  return ($dump | Where-Object { $_ -like 'screen=*' }).Count
}

Say ('== 0.3-42 演练 case=' + $Case + ' ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ==')
Say ('boot=' + (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('yyyy-MM-dd HH:mm:ss'))
Say ('screens_attached=' + (Screens-Attached))
Say ('sunshine=' + (Get-Service SunshineService).Status + ' assistant=' + (Get-Service SMLVddAssistant).Status)

switch ($Case) {
  'snapshot' {
    & $assistantExe --in-session snapshot 2>&1 | Out-Null
    Start-Sleep -Seconds 1
    Say '--- session-snapshot.txt ---'
    Get-Content $snapshotFile | ForEach-Object { Say $_ }
  }
  'gate' {
    Say ('check_session -> ' + (Pipe-Call 'check_session'))
    Say ('set_topology only -> ' + (Pipe-Call 'set_topology' 'only'))
    Say '（期望：资格 OK 时仍是 ERR|unsupported；没有活动会话时是 ERR|no_interactive_session|…）'
  }
  'deadline' {
    Say ('arm ' + $ConfirmSec + '|40 -> ' + (Pipe-Call 'arm' ($ConfirmSec.ToString() + '|40')))
    $t0 = Get-Date
    Start-Sleep -Seconds 46
    Say ('等到 ' + (Get-Date).ToString('HH:mm:ss') + '（arm 后 ' + [int]((Get-Date) - $t0).TotalSeconds + 's）')
    Say '--- assistant.log 尾部（期望 [VDD] assistant deadline: 40s 到期，自行恢复）---'
    Get-Content $logFile -Tail 12 | ForEach-Object { Say $_ }
  }
  'heartbeat' {
    Say ('arm ' + $ConfirmSec + '|600 -> ' + (Pipe-Call 'arm' ($ConfirmSec.ToString() + '|600')))
    $n = [Math]::Max(1, [int]($Seconds / 30))
    for ($i = 1; $i -le $n; $i++) {
      Start-Sleep -Seconds 30
      Say ('heartbeat#' + $i + ' ' + (Get-Date).ToString('HH:mm:ss') + ' -> ' + (Pipe-Call 'heartbeat'))
    }
    Say '（期望：没有 assistant deadline / heartbeat 自行恢复日志）'
    Say '--- assistant.log 尾部 ---'
    Get-Content $logFile -Tail 8 | ForEach-Object { Say $_ }
  }
  'hotkey' {
    Say ('arm ' + $ConfirmSec + '|600 -> ' + (Pipe-Call 'arm' ($ConfirmSec.ToString() + '|600')))
    Say '请在 20 秒内到被控端桌面按 Ctrl+Alt+Shift+F'
    Start-Sleep -Seconds 22
    Say '--- assistant.log 尾部（期望 [VDD] hotkey: 用户强制恢复）---'
    Get-Content $logFile -Tail 10 | ForEach-Object { Say $_ }
  }
  'watchdog' {
    Say ('prepare(mode=dryrun) -> ' + (Host-Call '/sml/vdd/prepare' 'POST' '{"mode":"dryrun","width":1920,"height":1080,"hz":60}'))
    Say ('不 confirm，等 ' + ($ConfirmSec + 8) + 's 让 host 看门狗到点')
    Start-Sleep -Seconds ($ConfirmSec + 8)
    Say ('status -> ' + (Host-Call '/sml/vdd/status'))
    Say '（期望：sunshine.log 出现 [VDD] watchdog: … 未收到会话确认，强制恢复）'
    Say '--- 自己到 C:\Program Files\SunMoonLink\config\sunshine.log 对原文 ---'
  }
}

Say ('--- 结束，屏数（attached）=' + (Screens-Attached) + ' ---')
$lines -join "`r`n" | Set-Content -LiteralPath $outFile -Encoding UTF8
Write-Host ('证据已写: ' + $outFile)
