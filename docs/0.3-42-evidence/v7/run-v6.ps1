param(
  [string]$EvidenceDir = 'D:\dev\SunMoonLink\docs\0.3-42-evidence\v7',
  [string]$Tag = 'v6-hotkey'
)
$ErrorActionPreference = 'Continue'
$scriptDir = 'D:\dev\SunMoonLink\tools\vdd-dryrun'
$out = Join-Path $EvidenceDir ("{0}-{1}.txt" -f $Tag, (Get-Date -Format 'yyyyMMdd-HHmmss'))
$manual = 'C:\ProgramData\SunMoonLink\VddAssistant\needs-manual.txt'
$snap = 'C:\ProgramData\SunMoonLink\VddAssistant\session-snapshot.txt'
function Log([string]$s) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $s
  Write-Host $line
  Add-Content -LiteralPath $out -Value $line -Encoding utf8
}
function Call([string]$p, [string]$m = 'GET', [string]$b = '') {
  Log ("CMD> host-call.ps1 -Path $p -Method $m -Body '$b'")
  $r = & (Join-Path $scriptDir 'host-call.ps1') -Path $p -Method $m -Body $b
  Log ("RES< $r")
  return $r
}

Add-Type -Namespace W -Name K -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true)]
public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.UIntPtr dwExtraInfo);
'@
function PressHotkey() {
  # Ctrl + Alt + Shift + F：按下 → 松开
  $CK = 0x11; $AK = 0x12; $SK = 0x10; $FK = 0x46
  [W.K]::keybd_event($CK, 0, 0, [UIntPtr]::Zero)
  [W.K]::keybd_event($AK, 0, 0, [UIntPtr]::Zero)
  [W.K]::keybd_event($SK, 0, 0, [UIntPtr]::Zero)
  [W.K]::keybd_event($FK, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 120
  [W.K]::keybd_event($FK, 0, 2, [UIntPtr]::Zero)
  [W.K]::keybd_event($SK, 0, 2, [UIntPtr]::Zero)
  [W.K]::keybd_event($AK, 0, 2, [UIntPtr]::Zero)
  [W.K]::keybd_event($CK, 0, 2, [UIntPtr]::Zero)
}

Log '=== V6：prepare(extend) 后在桌面按 Ctrl+Alt+Shift+F，5s 内收屏 ==='
$h = Get-Item 'C:\Program Files\SunMoonLink\Sunshine.exe'
$a = Get-Item 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe'
Log ("host 版本：{0} B / {1}" -f $h.Length, $h.LastWriteTime)
Log ("助手版本：{0} B / {1}" -f $a.Length, $a.LastWriteTime)
Log ("起始 needs-manual：" + (Test-Path $manual))
Call '/sml/vdd/prepare' 'POST' '{"mode":"extend","width":2560,"height":1440,"hz":60}' | Out-Null
Call '/sml/vdd/status' | Out-Null
Log 'SNAPSHOT（prepare 之后）='
Get-Content -LiteralPath $snap -Raw | ForEach-Object { Add-Content -LiteralPath $out -Value $_ -Encoding utf8; Write-Host $_ }

$t0 = Get-Date
Log '>>> 合成按键 Ctrl+Alt+Shift+F（keybd_event，按下+抬起各 4 个键）'
PressHotkey
Log '<<< 按键已发出，开始每 1s 轮询 status'
for ($i = 1; $i -le 8; $i++) {
  Start-Sleep -Seconds 1
  $el = [int]((Get-Date) - $t0).TotalSeconds
  Log "--- 按键后 t+$el s ---"
  Call '/sml/vdd/status' | Out-Null
  if ($i -ge 2 -and -not (Test-Path $manual)) { }
  if ($i -ge 6) { break }
}
Log ("needs-manual 是否存在：" + (Test-Path $manual))
Log 'SNAPSHOT（热键恢复之后）='
Get-Content -LiteralPath $snap -Raw | ForEach-Object { Add-Content -LiteralPath $out -Value $_ -Encoding utf8; Write-Host $_ }
Log 'D U M P>'
$dump = & 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe' --in-session dump 2>&1 | Out-String
Write-Host $dump; Add-Content -LiteralPath $out -Value $dump -Encoding utf8
Log '=== host 日志（热键/恢复相关）==='
$lines = Select-String -Path 'C:\Program Files\SunMoonLink\config\sunshine.log' -Pattern 'hotkey|watchdog|会话恢复结果|快照已按' | Select-Object -Last 14 | ForEach-Object { $_.Line }
$lines | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $out -Value $_ -Encoding utf8 }
Log ("证据文件：" + $out)
