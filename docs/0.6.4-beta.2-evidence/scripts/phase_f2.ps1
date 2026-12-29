param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab1-20261229.log")
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"
function State { node "$S\cdp.js" eval "(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;return JSON.stringify({view:S.view,mode:S.opts.mouseMode,hud:s?s.hud:null});})()" }
function ReadLog { $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
$np = Get-Process notepad | Where-Object { $_.MainWindowTitle -like '*Notepad*' } | Select-Object -First 1
"--- f2 (clean) Alt+Tab to local notepad pid=$($np.Id) type z9x8c7 at $(Get-Date -Format HH:mm:ss.fff)"
$n = (ReadLog).Length
& pwsh -NoProfile -File "$S\focus_inst.ps1" -ProcName notepad | ForEach-Object { "focus notepad: $_" }
Start-Sleep -Milliseconds 400
& pwsh -NoProfile -File "$S\focus_inst.ps1" | ForEach-Object { "focus client: $_" }
Start-Sleep -Milliseconds 400
& pwsh -NoProfile -File "$S\reg_keys.ps1" -Action alt_tab
Start-Sleep -Milliseconds 900
& pwsh -NoProfile -File "$S\fg_state.ps1"
& pwsh -NoProfile -File "$S\type_chars.ps1" -Text 'z9x8c7' | ForEach-Object { "typed: $_" }
Start-Sleep -Milliseconds 800
& pwsh -NoProfile -File "$S\fg_state.ps1"
"STATE: $(State)"
Start-Sleep -Milliseconds 1200
$l = ReadLog
"---- core after f2-clean (lines $n..$($l.Length-1)) ----"
for ($i=$n; $i -lt $l.Length; $i++) { if ($l[$i] -match '键盘 \| 转发|拒:前台|输入\] 键盘') { $l[$i] } }