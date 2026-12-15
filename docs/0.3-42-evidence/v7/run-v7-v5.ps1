param(
  [string]$EvidenceDir = 'D:\dev\SunMoonLink\docs\0.3-42-evidence\v7',
  [string]$Tag = 'v7-fail-and-v5-token'
)
$ErrorActionPreference = 'Continue'
$scriptDir = 'D:\dev\SunMoonLink\tools\vdd-dryrun'
$out = Join-Path $EvidenceDir ("{0}-{1}.txt" -f $Tag, (Get-Date -Format 'yyyyMMdd-HHmmss'))
$snap = 'C:\ProgramData\SunMoonLink\VddAssistant\session-snapshot.txt'
$manual = 'C:\ProgramData\SunMoonLink\VddAssistant\needs-manual.txt'
$exe = 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe'
$tokenFile = 'C:\Program Files\SunMoonLink\config\local-auth.token'
function Log([string]$s) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $s
  Write-Host $line
  Add-Content -LiteralPath $out -Value $line -Encoding utf8
}
function Call([string]$p, [string]$m = 'GET', [string]$b = '', [hashtable]$h = @{}) {
  $hs = if ($h.Count -gt 0) { " -Headers " + (($h.GetEnumerator() | ForEach-Object { $_.Key }) -join ',') } else { '' }
  Log ("CMD> host-call.ps1 -Path $p -Method $m$hs -Body '$b'")
  $r = & (Join-Path $scriptDir 'host-call.ps1') -Path $p -Method $m -Body $b -Headers $h
  Log ("RES< $r")
  return $r
}
function ShowSnap([string]$title) {
  Log "SNAPSHOT（$title）="
  Get-Content -LiteralPath $snap -Raw | ForEach-Object { Add-Content -LiteralPath $out -Value $_ -Encoding utf8; Write-Host $_ }
}
function ShowDump {
  Log 'D U M P>'
  $d = & $exe --in-session dump 2>&1 | Out-String
  Write-Host $d; Add-Content -LiteralPath $out -Value $d -Encoding utf8
}

$h = Get-Item 'C:\Program Files\SunMoonLink\Sunshine.exe'
$a = Get-Item $exe
Log '=== V7：人为让装回失败（detach --drill 摘一块 → restore 到不存在的屏）→ 必须 restore_incomplete + needs_manual + dirty + exit=2 ==='
Log ("host 版本：{0} B / {1}" -f $h.Length, $h.LastWriteTime)
Log ("助手版本：{0} B / {1}" -f $a.Length, $a.LastWriteTime)
Log ("起始 needs-manual：" + (Test-Path $manual))
$backup = Join-Path $env:TEMP ('snap-before-v7-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
Copy-Item -LiteralPath $snap -Destination $backup -Force
Log ("原快照已备份 -> " + $backup)
ShowSnap '演练前'
ShowDump

Log '>>> detach \\.\DISPLAY2 --drill'
$r1 = & $exe --in-session detach '\\.\DISPLAY2' --drill 2>&1 | Out-String
Log ("detach exit=$LASTEXITCODE out=" + $r1.Trim())
ShowDump

Log '>>> 把快照里 DISPLAY2 换成不存在的 \\.\DISPLAY94（attached=1），模拟"要装回一块装不回来的屏"'
$orig = Get-Content -LiteralPath $snap -Raw
$rows = @($orig -split "`r?`n" | Where-Object { $_ -match '^screen=' })
$fakeRows = foreach ($r in $rows) {
  if ($r -match 'DISPLAY2\|') { $r -replace [regex]::Escape('\\.\DISPLAY2'), '\\.\DISPLAY94' } else { $r }
}
$doc = "at=" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "`r`ndeviceState=disabled`r`nlastEnd=dirty`r`nscreens_total=2`r`nscreens_on=2`r`n" + (($fakeRows | Where-Object { $_ -match 'attached=1' }) -join "`r`n") + "`r`n"
Set-Content -LiteralPath $snap -Value $doc -Encoding ascii -NoNewline
ShowSnap '失败注入后（要求 DISPLAY1 + 不存在的 DISPLAY94 都在桌面）'

Log '>>> --in-session replay（应 exit=2、ERR|restore_incomplete）'
$r2 = & $exe --in-session replay 2>&1 | Out-String
$ec = $LASTEXITCODE
Log ("replay exit=$ec")
Log ("replay out=" + $r2.Trim())
Log ("needs-manual 是否存在：" + (Test-Path $manual))
if (Test-Path $manual) { $mc = Get-Content -LiteralPath $manual -Raw; Add-Content -LiteralPath $out -Value $mc -Encoding utf8; Write-Host $mc }
ShowSnap '失败后（lastEnd 必须保持 dirty）'
Call '/sml/vdd/status' | Out-Null

Log '=== V5a：不带 token、dev_mode=0 调 clear-manual → 必须被拒（409 ERR|dev_mode_required）==='
Call '/sml/vdd/clear-manual' 'POST' '{"reason":"V5a 无 token 试探"}' | Out-Null
Log ("needs-manual 还在吗：" + (Test-Path $manual))

Log '=== V5b：带 X-Sunshine-Local-Token 调 clear-manual → 必须 200 且标记被清 ==='
$tok = (Get-Content -LiteralPath $tokenFile -Raw).Trim()
Log ("token 文件：{0}（长度 {1}，只记长度不记明文）" -f $tokenFile, $tok.Length)
Call '/sml/vdd/clear-manual' 'POST' '{"reason":"V7 演练收尾，本地 token 清标记"}' @{ 'X-Sunshine-Local-Token' = $tok } | Out-Null
Log ("needs-manual 是否存在：" + (Test-Path $manual))
Call '/sml/vdd/status' | Out-Null

Log '=== 收尾：把 DISPLAY2 装回来（快照写回 DISPLAY1+DISPLAY2 真身 → replay 应把它拉回桌面）==='
$real = "at=" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "`r`ndeviceState=disabled`r`nlastEnd=dirty`r`nscreens_total=2`r`nscreens_on=2`r`n" +
        "screen=\\.\DISPLAY1|2560|1440|180|0|0|primary|attached=1|mode_ok=1`r`n" +
        "screen=\\.\DISPLAY2|2560|1600|180|-2560|0|secondary|attached=1|mode_ok=1`r`n"
Set-Content -LiteralPath $snap -Value $real -Encoding ascii -NoNewline
ShowSnap '收尾前（写回真身两块）'
$r3 = & $exe --in-session replay 2>&1 | Out-String
Log ("收尾 replay exit=$LASTEXITCODE out=" + $r3.Trim())
ShowDump
ShowSnap '收尾后'
Log '=== host 日志（失败/清标记/收尾相关）==='
$lines = Select-String -Path 'C:\Program Files\SunMoonLink\config\sunshine.log' -Pattern 'restore_incomplete|restore_extra|manual flag cleared|装回屏失败|快照已按|会话恢复结果' | Select-Object -Last 12 | ForEach-Object { $_.Line }
$lines | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $out -Value $_ -Encoding utf8 }
Log ("证据文件：" + $out)
