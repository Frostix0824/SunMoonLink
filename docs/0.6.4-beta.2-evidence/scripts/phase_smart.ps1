param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab2-20261229.log", [string]$Prefix = 'd')
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"; $screens = "$ev\screens"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function State { node "$S\cdp.js" eval "(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;var lh=document.getElementById('lockHint');return JSON.stringify({view:S.view,mode:S.opts.mouseMode,disp:S.rd.dispMode,full:!!S.full,hud:s?s.hud:null,lockHint:lh?lh.textContent:'',lockHintClass:lh?lh.className:''});})()" }
function ReadLog { if(-not (Test-Path $TabLog)){return @()}; $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="$screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
function DumpLog($label,$from){ "---- $label ----"; $l=ReadLog; for($i=$from;$i -lt $l.Length;$i++){ if($l[$i] -match '快捷键|强制释放|已恢复鼠标|补松|进入捕获|退出锁定|进入锁定|系统键捕获|hud |\[输入\]\[智能\]|reason=|本地光标|画面内本机光标|强制相对|退出相对|解锁'){ $l[$i] } }; "lines=$from..$($l.Length-1)" }
"## Smart relative phase prefix=$Prefix $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') log=$TabLog"
node "$S\set_mode.js" "智能"
node "$S\cdp.js" eval "setDispMode('无边框全屏').then(function(){return 'disp_ok';})"
Start-Sleep -Milliseconds 1800
"STATE after fullscreen: $(State)"
& pwsh -NoProfile -File "$S\focus_inst.ps1"
Start-Sleep -Milliseconds 500
"fg=$( & pwsh -NoProfile -File "$S\fg_state.ps1" )"
Shot "${Prefix}_smart_before_click"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\click_at.ps1" -X 1280 -Y 720
Start-Sleep -Milliseconds 1500
"STATE after click: $(State)"
DumpLog 'D1 relative-locked after click' $n
Shot "${Prefix}_smart_relative_locked"

"--- D2 release (Ctrl+Alt+Enter) at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 1100
"STATE after release: $(State)"
DumpLog 'D2 release' $n
Shot "${Prefix}_smart_released"

"--- D3 restore (again) at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 1100
"STATE after restore: $(State)"
DumpLog 'D3 restore' $n
Shot "${Prefix}_smart_recaptured"

"--- D4 long press 1200ms at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\hotkey_hold.ps1" -Mode hold_rel -HoldMs 1200
Start-Sleep -Milliseconds 1100
"STATE after longpress: $(State)"
DumpLog 'D4 longpress' $n
Shot "${Prefix}_smart_after_longpress"

"--- D5 restore + quick double press at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 900
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 500
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 1100
"STATE after doublepress: $(State)"
DumpLog 'D5 single-restore-then-doublepress' $n
Shot "${Prefix}_smart_after_doublepress"