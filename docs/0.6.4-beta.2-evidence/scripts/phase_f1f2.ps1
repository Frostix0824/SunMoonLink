param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab1-20261229.log")
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'
$S = "$ev\scripts"
function State {
  node "$S\cdp.js" eval "(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;var lh=document.getElementById('lockHint');return JSON.stringify({view:S.view,mode:S.opts.mouseMode,disp:S.rd.dispMode,full:!!S.full,hud:s?s.hud:null,lockHint:lh?lh.textContent:'',lockHintClass:lh?lh.className:'',tabs:S.tabs.map(function(x){return x.id}),active:S.active,remote:S.remote});})()"
}
function ReadLog { if (-not (Test-Path $TabLog)) { return @() }; $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Dump($label, $from, $pat) { "---- $label (lines $from..$((ReadLog).Length-1)) ----"; $l=ReadLog; for ($i=$from; $i -lt $l.Length; $i++) { if ($l[$i] -match $pat) { $l[$i] } } }

"## f keyboard test $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  prod=0.6.4-beta.2 installed log=$TabLog"
"=== switch to client mode ==="
node "$S\set_mode.js" "使用主控端鼠标"
& pwsh -NoProfile -File "$S\focus_inst.ps1"
& pwsh -NoProfile -File "$S\input_client.ps1" -MoveTo 1280,748 -Click
Start-Sleep -Milliseconds 800
"STATE after click: $(State)"
& pwsh -NoProfile -File "$S\fg_state.ps1"

"--- f1 Client mode in-picture type q1w2e3 at $(Get-Date -Format HH:mm:ss.fff)"
$n = (ReadLog).Length
& pwsh -NoProfile -File "$S\type_chars.ps1" -Text 'q1w2e3' | ForEach-Object { "typed: $_" }
Start-Sleep -Milliseconds 1500
Dump 'core after f1' $n '键盘 \| 转发|按键 \d|拒:前台'
"STATE: $(State)"

"--- f2 Alt+Tab to local notepad, type z9x8c7 at $(Get-Date -Format HH:mm:ss.fff)"
$n2 = (ReadLog).Length
& pwsh -NoProfile -File "$S\focus_inst.ps1"
& pwsh -NoProfile -File "$S\reg_keys.ps1" -Action alt_tab
Start-Sleep -Milliseconds 900
& pwsh -NoProfile -File "$S\fg_state.ps1"
& pwsh -NoProfile -File "$S\type_chars.ps1" -Text 'z9x8c7' | ForEach-Object { "typed: $_" }
Start-Sleep -Milliseconds 600
& pwsh -NoProfile -File "$S\fg_state.ps1"
"STATE: $(State)"
Dump 'core after f2' $n2 '键盘 \| 转发|拒:前台|画面内本机光标'