param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab1-20261229.log", [int]$Cycles = 5)
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"
function ReadLog { $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
$n = (ReadLog).Length
"## mouse mode 3-mode x $Cycles switch test $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
$labels = @('使用被控端鼠标','使用主控端鼠标','智能')
for ($c = 1; $c -le $Cycles; $c++) {
  foreach ($lb in $labels) {
    $out = node "$S\set_mode.js" $lb | Out-String
    $o = $out | ConvertFrom-Json
    $h = $o.after.hud
    "cycle=$c label=$lb clicked=$($o.clicked) mode=$($o.after.mode) hud.mouse=$($h.mouse) hud.keyboard=$($h.keyboard) hud.locked=$($h.locked) hud.released=$($h.released) hud.mode=$($h.mode) hud.hide=$($h.hide) lockHint=[$($o.after.lockHint)]"
  }
}
Start-Sleep -Milliseconds 600
$l = ReadLog
"---- core mouseMode lines (from $n) ----"
for ($i=$n; $i -lt $l.Length; $i++) { if ($l[$i] -match 'mouseMode=|本地光标已恢复|进入捕获|退出锁定') { $l[$i] } }