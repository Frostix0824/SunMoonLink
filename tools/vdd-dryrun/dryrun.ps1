<#
  0.3-42 黑屏兜底演练脚本（入库件）

  0.3-42 返工后口径：装回屏（CCD）和恢复复核都跑在交互会话的助手侧，
  所以下面这些 case 不需要 host 配对证书就能复现。

    .\dryrun.ps1 -Case snapshot                        # T01 全屏集合快照
    .\dryrun.ps1 -Case detach -Device \\.\DISPLAY2     # 演练用摘屏（等价独占关屏那一下）
    .\dryrun.ps1 -Case dump                            # 当前屏数 / CCD 路径 / 设备态
    .\dryrun.ps1 -Case deadline -ConfirmSec 30         # arm 30|40，等它自己到期装回
    .\dryrun.ps1 -Case deadline -ConfirmSec 30 -Dryrun # 演练模式：不许有任何真实动作
    .\dryrun.ps1 -Case heartbeat -Seconds 130
    .\dryrun.ps1 -Case gate                            # 资格闸门：OK / unsupported 两条
    .\dryrun.ps1 -Case hotkey                          # 需人工到被控桌面按 Ctrl+Alt+Shift+F

  host 侧（D1/D3/D4，要配对证书；pfx 含私钥，不入库）：
    .\dryrun.ps1 -Case watchdog -HostBase https://127.0.0.1:47984 -Pfx .\client.pfx -PfxPass ***

  证据落 docs\0.3-42-evidence\dryrun\<case>-<时间戳>.txt，只认原文。
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('snapshot', 'dump', 'detach', 'deadline', 'heartbeat', 'gate', 'hotkey', 'watchdog')][string]$Case,
  [string]$Device = '\\.\DISPLAY2',
  [int]$Seconds = 130,
  [int]$ConfirmSec = 30,
  [switch]$Dryrun,
  [string]$HostBase = '',
  [string]$Pfx = '',
  [string]$PfxPass = '',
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
$outFile = Join-Path $EvidenceDir "$Case$(if($Dryrun){'-dryrun'})-$stamp.txt"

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

function LastEnd { return (Select-String -Path $snapshotFile -Pattern '^lastEnd=').Line }

Say ('== 0.3-42 演练 case=' + $Case + $(if ($Dryrun) { '（演练模式）' } else { '' }) + ' ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ==')
Say ('boot=' + (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('yyyy-MM-dd HH:mm:ss'))
Say ('sunshine=' + (Get-Service SunshineService).Status + ' assistant=' + (Get-Service SMLVddAssistant).Status)
Say ('快照 ' + (LastEnd))

switch ($Case) {
  'dump' {
    Say ((& $assistantExe --in-session dump 2>&1 | Out-String).Trim())
  }
  'snapshot' {
    Say ((& $assistantExe --in-session snapshot 2>&1 | Out-String).Trim())
    Start-Sleep -Seconds 1
    Say '--- session-snapshot.txt ---'
    Get-Content $snapshotFile | ForEach-Object { Say $_ }
  }
  'detach' {
    Say ('detach ' + $Device + ' -> ' + ((& $assistantExe --in-session detach $Device 2>&1 | Out-String).Trim()))
    Start-Sleep -Seconds 3
    Say ((& $assistantExe --in-session dump 2>&1 | Out-String).Trim())
  }
  'gate' {
    Say ('check_session -> ' + (Pipe-Call 'check_session'))
    Say ('set_topology only -> ' + (Pipe-Call 'set_topology' 'only'))
  }
  'deadline' {
    $spec = $ConfirmSec.ToString() + '|40' + $(if ($Dryrun) { '|dryrun' } else { '' })
    Say ('arm ' + $spec + ' -> ' + (Pipe-Call 'arm' $spec))
    $t0 = Get-Date
    Start-Sleep -Seconds 46
    Say ('等到 ' + (Get-Date).ToString('HH:mm:ss') + '（arm 后 ' + [int]((Get-Date) - $t0).TotalSeconds + 's）')
    Say ('快照 ' + (LastEnd) + ' / needs-manual 存在=' + (Test-Path (Join-Path $root 'needs-manual.txt')))
    Say ((& $assistantExe --in-session dump 2>&1 | Out-String).Trim())
    Say '--- assistant.log 尾部 18 行 ---'
    Get-Content $logFile -Tail 18 | ForEach-Object { Say $_ }
  }
  'heartbeat' {
    Say ('arm ' + $ConfirmSec + '|600 -> ' + (Pipe-Call 'arm' ($ConfirmSec.ToString() + '|600')))
    $n = [Math]::Max(1, [int]($Seconds / 30))
    for ($i = 1; $i -le $n; $i++) {
      Start-Sleep -Seconds 30
      Say ('heartbeat#' + $i + ' ' + (Get-Date).ToString('HH:mm:ss') + ' -> ' + (Pipe-Call 'heartbeat'))
    }
    Say '--- assistant.log 尾部 ---'
    Get-Content $logFile -Tail 8 | ForEach-Object { Say $_ }
  }
  'hotkey' {
    Say ('arm ' + $ConfirmSec + '|600 -> ' + (Pipe-Call 'arm' ($ConfirmSec.ToString() + '|600')))
    Say '请在 20 秒内到被控桌面按 Ctrl+Alt+Shift+F'
    Start-Sleep -Seconds 22
    Get-Content $logFile -Tail 10 | ForEach-Object { Say $_ }
  }
  'watchdog' {
    Say ('prepare(mode=dryrun) -> ' + (Host-Call '/sml/vdd/prepare' 'POST' '{"mode":"dryrun","width":1920,"height":1080,"hz":60}'))
    Say ('不 confirm，等 ' + ($ConfirmSec + 95) + 's 让 host 看门狗到点')
    Start-Sleep -Seconds ($ConfirmSec + 95)
    Say ('status -> ' + (Host-Call '/sml/vdd/status'))
  }
}

Say ('--- 结束：' + (LastEnd) + ' ---')
$lines -join "`r`n" | Set-Content -LiteralPath $outFile -Encoding UTF8
Write-Host ('证据已写: ' + $outFile)
