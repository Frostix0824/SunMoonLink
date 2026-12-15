param(
  [string]$EvidenceDir = 'D:\dev\SunMoonLink\docs\0.3-42-evidence\v7',
  [string]$Tag = 'v4-idle-restore'
)
$ErrorActionPreference = 'Stop'
$scriptDir = 'D:\dev\SunMoonLink\tools\vdd-dryrun'
$out = Join-Path $EvidenceDir ("{0}-{1}.txt" -f $Tag, (Get-Date -Format 'yyyyMMdd-HHmmss'))
function Log([string]$s) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $s
  Write-Host $line
  Add-Content -LiteralPath $out -Value $line -Encoding utf8
}
function Call([string]$p, [string]$m = 'GET', [string]$b = '') {
  Log ("CMD> host-call.ps1 -Path $p -Method $m -Body '$b'")
  $r = & (Join-Path $scriptDir 'host-call.ps1') -Path $p -Method $m -Body $b
  Log ("RES< $r")
}
Log '=== V4：state=disabled、armed=0 下连调三次 restore，必须三次 200、status 不变、needs_manual 不出现 ==='
$snap = 'C:\ProgramData\SunMoonLink\VddAssistant\session-snapshot.txt'
$manual = 'C:\ProgramData\SunMoonLink\VddAssistant\needs-manual.txt'
Log ("起始 needs-manual：" + (Test-Path $manual))
Log 'SNAPSHOT（调用前）='
Get-Content -LiteralPath $snap -Raw | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $out -Value $_ -Encoding utf8 }
Call '/sml/vdd/status'
for ($i = 1; $i -le 3; $i++) {
  Log "--- 第 $i 次 restore ---"
  Call '/sml/vdd/restore' 'POST' '{"why":"idle-check"}'
  Call '/sml/vdd/status'
  Log ("needs-manual 是否存在：" + (Test-Path $manual))
}
Log 'SNAPSHOT（三次调用后，应与调用前一致：lastEnd=clean、screens_total=2）='
Get-Content -LiteralPath $snap -Raw | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $out -Value $_ -Encoding utf8 }
Log 'D U M P>'
$dump = & 'D:\dev\SunMoonLink\tools\vdd-assistant\VddAssistant.exe' --in-session dump 2>&1 | Out-String
Write-Host $dump; Add-Content -LiteralPath $out -Value $dump -Encoding utf8
Log '=== host 日志（空转复核行）==='
$lines = Select-String -Path 'C:\Program Files\SunMoonLink\config\sunshine.log' -Pattern '空转复核|manual flag|restore:' | Select-Object -Last 12 | ForEach-Object { $_.Line }
$lines | ForEach-Object { Write-Host $_; Add-Content -LiteralPath $out -Value $_ -Encoding utf8 }
Log ("证据文件：" + $out)
