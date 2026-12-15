<#
  0.3-42 黑屏兜底演练脚本（入库件）

  0.3-42 返工后口径：装回屏（CCD）和恢复复核都跑在交互会话的助手侧，
  所以下面这些 case 不需要 host 配对证书就能复现。

    .\dryrun.ps1 -Case snapshot                             # V1：摘屏前快照（全屏集合）
    .\dryrun.ps1 -Case detach -Device \\.\DISPLAY2          # 演练用摘屏（等价独占关屏那一下，必须带 --drill）
    .\dryrun.ps1 -Case snapshot -Tag after-detach           # V1：摘屏后快照（要出现 attached=0）
    .\dryrun.ps1 -Case dump                                 # 当前屏数 / CCD 路径 / 设备态
    .\dryrun.ps1 -Case deadline -ConfirmSec 30              # V2：arm 30|40，等它自己到期装回并复核
    .\dryrun.ps1 -Case deadline -ConfirmSec 30 -Dryrun      # V4：助手侧演练，不许有任何真实动作
    .\dryrun.ps1 -Case failmissing                          # V3：快照要一块回不来的屏，必须判失败
    .\dryrun.ps1 -Case hostdryrun -Pfx .\client.pfx -PfxPass ***   # V0：产品路径 prepare(mode=dryrun) 全程无副作用
    .\dryrun.ps1 -Case heartbeat -Seconds 130
    .\dryrun.ps1 -Case gate                                 # 资格闸门：OK / unsupported 两条
    .\dryrun.ps1 -Case hotkey                               # 需人工到被控桌面按 Ctrl+Alt+Shift+F

  host 侧（D1/D3/D4，要配对证书；pfx 含私钥，不入库）：
    .\dryrun.ps1 -Case watchdog -Pfx .\client.pfx -PfxPass ***

  证据落 docs\0.3-42-evidence\dryrun\<case>-<时间戳>.txt，只认原文。
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('snapshot', 'dump', 'detach', 'deadline', 'failmissing', 'failextra', 'hostdryrun', 'heartbeat', 'gate', 'hotkey', 'watchdog')][string]$Case,
  [string]$Device = '\\.\DISPLAY2',
  [string]$Tag = '',
  [int]$Seconds = 130,
  [int]$ConfirmSec = 30,
  [switch]$Dryrun,
  [string]$HostBase = 'https://127.0.0.1:47984',
  [string]$CertPath = 'C:\Users\26736\AppData\Local\SunMoonLink\client.crt',
  [string]$KeyPath = 'C:\Users\26736\AppData\Local\SunMoonLink\client.key',
  [string]$EvidenceDir = ''
)

$ErrorActionPreference = 'Stop'
$root = 'C:\ProgramData\SunMoonLink\VddAssistant'
$logFile = Join-Path $root 'assistant.log'
$snapshotFile = Join-Path $root 'session-snapshot.txt'
$manualFile = Join-Path $root 'needs-manual.txt'
$hostLog = 'C:\Program Files\SunMoonLink\config\sunshine.log'
$OpenSsl = 'D:\dev_fork\toolchain\msys64\ucrt64\bin\openssl.exe'
$assistantExe = Join-Path (Split-Path $PSScriptRoot -Parent) 'vdd-assistant\VddAssistant.exe'
if (-not $EvidenceDir) {
  $repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
  $EvidenceDir = Join-Path $repoRoot 'docs\0.3-42-evidence\dryrun'
}
New-Item -ItemType Directory -Force -Path $EvidenceDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$name = $Case + $(if ($Tag) { '-' + $Tag }) + $(if ($Dryrun) { '-dryrun' })
$outFile = Join-Path $EvidenceDir "$name-$stamp.txt"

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
  if (-not (Test-Path $CertPath) -or -not (Test-Path $KeyPath)) { throw ('host 侧演练需要客户端证书：-CertPath / -KeyPath（现在 ' + $CertPath + ' / ' + $KeyPath + '）') }
  # Windows 自带 curl 是 schannel，喂 PEM 私钥会 SEC_E_INTERNAL_ERROR，P12 也常被拒 —— 走 openssl s_client 才稳
  $req = "$method $path HTTP/1.1`r`nHost: 127.0.0.1`r`nContent-Type: application/json`r`nContent-Length: $([Text.Encoding]::UTF8.GetByteCount($body))`r`nConnection: close`r`n`r`n$body"
  $raw = ($req | & $OpenSsl s_client -quiet -connect 127.0.0.1:47984 -cert $CertPath -key $KeyPath -servername 127.0.0.1 2>$null | Out-String)
  $idx = $raw.IndexOf("`r`n`r`n")
  if ($idx -lt 0) { return $raw.Trim() }
  $head = $raw.Substring(0, $idx)
  $text = $raw.Substring($idx + 4).Trim()
  $status = ($head -split "`r`n")[0]
  return ($status + ' ' + $text)
}

function LastEnd { return (Select-String -Path $snapshotFile -Pattern '^lastEnd=').Line }
function LogSize([string]$path) { if (Test-Path $path) { (Get-Item $path).Length } else { 0 } }
function Log-Since([string]$path, [long]$offset, [scriptblock]$filter = $null) {
  if (-not (Test-Path $path)) { return @() }
  $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    $fs.Seek($offset, 'Begin') | Out-Null
    $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
    $text = $sr.ReadToEnd()
  } finally { $fs.Dispose() }
  $out = $text -split "`r?`n" | Where-Object { $_ -ne '' }
  if ($filter) { $out = $out | Where-Object { & $filter $_ } }
  return $out
}

function Run-InSession([string[]]$cmdArgs) {
  Say ('$ VddAssistant.exe --in-session ' + ($cmdArgs -join ' '))
  $out = (& $assistantExe '--in-session' @cmdArgs 2>&1 | Out-String).Trim()
  Say ($out)
  Say ('exit=' + $LASTEXITCODE)
  return $LASTEXITCODE
}

Say ('== 0.3-42 演练 case=' + $Case + $(if ($Tag) { ' tag=' + $Tag } else { '' }) + $(if ($Dryrun) { '（演练模式）' } else { '' }) + ' ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ==')
Say ('boot=' + (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('yyyy-MM-dd HH:mm:ss') + ' now=' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Say ('sunshine=' + (Get-Service SunshineService).Status + ' assistant=' + (Get-Service SMLVddAssistant).Status)
$hostItem = Get-Item 'C:\Program Files\SunMoonLink\Sunshine.exe'
Say ('host_exe=' + $hostItem.Length + 'B ' + $hostItem.LastWriteTime.ToString('HH:mm:ss'))
$asItem = Get-Item $assistantExe
Say ('assistant_exe=' + $asItem.Length + 'B ' + $asItem.LastWriteTime.ToString('HH:mm:ss'))
Say ('快照 ' + (LastEnd))

switch ($Case) {
  'dump' {
    Run-InSession @('dump') | Out-Null
  }
  'snapshot' {
    Say '--- 快照前 dump ---'
    Run-InSession @('dump') | Out-Null
    Say '--- 采快照 ---'
    Run-InSession @('snapshot') | Out-Null
    Start-Sleep -Seconds 1
    Say '--- session-snapshot.txt 原文 ---'
    Get-Content $snapshotFile | ForEach-Object { Say $_ }
    $txt = Get-Content $snapshotFile -Raw
    Say ('检查：attached=0 出现=' + ($txt -match 'attached=0') + ' screens_total=' + ([regex]::Match($txt, 'screens_total=(\d+)').Groups[1].Value) + ' screens_on=' + ([regex]::Match($txt, 'screens_on=(\d+)').Groups[1].Value))
  }
  'detach' {
    Run-InSession @('detach', $Device, '--drill') | Out-Null
    Start-Sleep -Seconds 3
    Say '--- 摘屏后 dump ---'
    Run-InSession @('dump') | Out-Null
    Say '--- assistant.log 尾部 6 行 ---'
    Get-Content $logFile -Tail 6 | ForEach-Object { Say $_ }
  }
  'gate' {
    Say ('check_session -> ' + (Pipe-Call 'check_session'))
    Say ('set_topology only -> ' + (Pipe-Call 'set_topology' 'only'))
  }
  'deadline' {
    $spec = $ConfirmSec.ToString() + '|40' + $(if ($Dryrun) { '|dryrun' } else { '' })
    $logOff = LogSize $logFile
    Say ('arm ' + $spec + ' -> ' + (Pipe-Call 'arm' $spec) + '   @' + (Get-Date -Format 'HH:mm:ss'))
    $t0 = Get-Date
    Start-Sleep -Seconds 46
    Say ('等到 ' + (Get-Date).ToString('HH:mm:ss') + '（arm 后 ' + [int]((Get-Date) - $t0).TotalSeconds + 's）')
    Say ('快照 ' + (LastEnd) + ' / needs-manual 存在=' + (Test-Path $manualFile))
    Say '--- dump ---'
    Run-InSession @('dump') | Out-Null
    Say '--- 到期窗口内 assistant.log（全量，不裁剪） ---'
    Log-Since $logFile $logOff | ForEach-Object { Say $_ }
  }
  'failmissing' {
    $backup = Join-Path $env:TEMP ('snapshot-backup-' + $stamp + '.txt')
    Copy-Item -LiteralPath $snapshotFile -Destination $backup -Force
    Say ('原始快照已备份 -> ' + $backup)
    $orig = Get-Content $snapshotFile -Raw
    $body = ($orig -split "`r?`n" | Where-Object { $_ -match '^screen=' }) -join "`r`n"
    $total = ([regex]::Match($orig, 'screens_total=(\d+)').Groups[1].Value)
    $on = ([regex]::Match($orig, 'screens_on=(\d+)').Groups[1].Value)
    $fake = "screen=\\.\DISPLAY9|1920|1080|60|-3840|0|secondary|attached=1|mode_ok=1"
    $doc = @"
at=$((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
deviceState=disabled
lastEnd=dirty
screens_total=$([int]$total + 1)
screens_on=$([int]$on + 1)
$body
$fake
"@
    Say '--- 注入的快照（要求一块并不存在的屏 \\.\DISPLAY9 回桌面） ---'
    $doc -split "`r?`n" | ForEach-Object { Say $_ }
    Set-Content -LiteralPath $snapshotFile -Value $doc -Encoding UTF8 -NoNewline
    $logOff = LogSize $logFile
    Say '--- 跑恢复（应该判失败） ---'
    $rc = Run-InSession @('replay')
    Say ('快照现在=' + (LastEnd) + ' / needs-manual 存在=' + (Test-Path $manualFile))
    if (Test-Path $manualFile) { Say ('needs-manual 内容: ' + (Get-Content $manualFile -Raw).Trim()) }
    Say '--- 恢复窗口内 assistant.log（全量） ---'
    Log-Since $logFile $logOff | ForEach-Object { Say $_ }
    Say ('判定：exit=' + $rc + '（2=少屏/多屏失败），期望 2；dirty 保持=' + ((LastEnd) -notmatch 'clean'))
    # 复原：把真快照放回，清人工标记
    Copy-Item -LiteralPath $backup -Destination $snapshotFile -Force
    Say ('真快照已还原，' + (LastEnd))
    if (Test-Path $manualFile) { Say ('clear-manual -> ' + (Host-Call '/sml/vdd/clear-manual' 'POST' '{"reason":"dryrun V3 收尾"}')) }
    
    Say '--- 复原后 dump ---'
    Run-InSession @('dump') | Out-Null
  }
  'failextra' {
    # 反向：快照只要求 DISPLAY1，桌面上却还挂着 DISPLAY2 → 必须判 restore_extra（多一块也算失败）
    $backup = Join-Path $env:TEMP ('snapshot-backup-' + $stamp + '.txt')
    Copy-Item -LiteralPath $snapshotFile -Destination $backup -Force
    Say ('原始快照已备份 -> ' + $backup)
    $orig = Get-Content $snapshotFile -Raw
    $rows = @($orig -split "`r?`n" | Where-Object { $_ -match '^screen=' })
    $keep = @($rows | Where-Object { $_ -match 'primary' })
    if ($keep.Count -eq 0) { $keep = @($rows[0]) }
    $doc = @"
at=$((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
deviceState=disabled
lastEnd=dirty
screens_total=1
screens_on=1
$($keep -join "`r`n")
"@
    Say '--- 注入的快照（只要求主屏，桌面上会多出别的屏） ---'
    $doc -split "`r?`n" | ForEach-Object { Say $_ }
    Set-Content -LiteralPath $snapshotFile -Value $doc -Encoding UTF8 -NoNewline
    $logOff = LogSize $logFile
    Say '--- 跑恢复（应该判 restore_extra） ---'
    $rc = Run-InSession @('replay')
    Say ('快照现在=' + (LastEnd) + ' / needs-manual 存在=' + (Test-Path $manualFile))
    if (Test-Path $manualFile) { Say ('needs-manual 内容: ' + (Get-Content $manualFile -Raw).Trim()) }
    Say '--- 恢复窗口内 assistant.log（全量） ---'
    Log-Since $logFile $logOff | ForEach-Object { Say $_ }
    Say ('判定：exit=' + $rc + '（2=少屏/多屏失败），期望 2；dirty 保持=' + ((LastEnd) -notmatch 'clean'))
    Copy-Item -LiteralPath $backup -Destination $snapshotFile -Force
    Say ('真快照已还原，' + (LastEnd))
    if (Test-Path $manualFile) { Say ('clear-manual -> ' + (Host-Call '/sml/vdd/clear-manual' 'POST' '{"reason":"dryrun 多屏用例收尾"}')) }
    Say '--- 复原后 dump ---'
    Run-InSession @('dump') | Out-Null
  }
  'hostdryrun' {
    $logOff = LogSize $logFile
    $hostOff = LogSize $hostLog
    Say '--- 产品路径：POST /sml/vdd/prepare {"mode":"dryrun"} ---'
    Say ('$ curl --cert client.pfx -X POST ' + $HostBase + '/sml/vdd/prepare -d {"mode":"dryrun"}   @' + (Get-Date -Format 'HH:mm:ss'))
    $resp = Host-Call '/sml/vdd/prepare' 'POST' '{"mode":"dryrun"}'
    Say ('返回体: ' + $resp)
    Say ('status（arm 后）: ' + (Host-Call '/sml/vdd/status'))
    Say ('快照 ' + (LastEnd) + ' / needs-manual 存在=' + (Test-Path $manualFile))
    Say '--- 不 confirm，等 host 看门狗(30s) 与助手 deadline(40s) 都过期 ---'
    Start-Sleep -Seconds 50
    Say ('等到 ' + (Get-Date).ToString('HH:mm:ss'))
    Say ('status（过期后）: ' + (Host-Call '/sml/vdd/status'))
    Say ('快照 ' + (LastEnd) + ' / needs-manual 存在=' + (Test-Path $manualFile))
    Say '--- dump ---'
    Run-InSession @('dump') | Out-Null
    Say '--- 窗口内 assistant.log（全量，逐行看有没有 SetDisplayConfig/回放/clean） ---'
    $al = Log-Since $logFile $logOff
    $al | ForEach-Object { Say $_ }
    $sdcCalls = @($al | Where-Object { $_ -match 'SetDisplayConfig' -and $_ -notmatch '不调 SetDisplayConfig' })
    Say ('检查：真实 SetDisplayConfig 调用行=' + $sdcCalls.Count +
         ' / 回放行=' + @($al | Where-Object { $_ -match '回放 ' }).Count +
         ' / 标 clean 行=' + @($al | Where-Object { $_ -match 'mark_restored|已标 clean|标记 clean' }).Count)
    Say '--- 窗口内 sunshine.log 的 VDD 行 ---'
    Log-Since $hostLog $hostOff { param($l) $l -match '\[VDD\]' } | ForEach-Object { Say $_ }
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
