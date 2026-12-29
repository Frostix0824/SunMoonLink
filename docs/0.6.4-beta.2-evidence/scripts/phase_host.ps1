param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab1-20261229.log", [string]$Prefix = 'c')
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"; $screens = "$ev\screens"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function State { node "$S\cdp.js" eval "(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;var lh=document.getElementById('lockHint');return JSON.stringify({view:S.view,mode:S.opts.mouseMode,hud:s?s.hud:null,lockHint:lh?lh.textContent:'',lockHintClass:lh?lh.className:''});})()" }
function ReadLog { $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="$screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
function DumpLog($label,$from){
  "---- $label ----"
  $l=ReadLog; $out=@()
  for($i=$from;$i -lt $l.Length;$i++){ if($l[$i] -match '快捷键|强制释放|已恢复鼠标|补松|进入捕获|退出锁定|进入锁定|系统键捕获|hud |已发一次绝对|本地光标|画面内本机光标'){ $out += $l[$i] } }
  $out | Select-Object -Last 18 | ForEach-Object { $_ }
  "lines=$from..$($l.Length-1)"
}
"## Host mode phase prefix=$Prefix $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') log=$TabLog"
"=== switch to host mode ==="
node "$S\set_mode.js" "使用被控端鼠标"
& pwsh -NoProfile -File "$S\focus_inst.ps1"
Start-Sleep -Milliseconds 500
& pwsh -NoProfile -File "$S\input_client.ps1" -MoveTo 1280,748 -Click
Start-Sleep -Milliseconds 1000
"STATE after click-lock: $(State)"
& pwsh -NoProfile -File "$S\fg_state.ps1"
$n=(ReadLog).Length
DumpLog 'H0 locked-before-enter' ([Math]::Max(0,$n-12))
Shot "${Prefix}_host_before_enter"

"--- f3 Host locked system keys (alt_tab / win / alt_f4) at $(Get-Date -Format HH:mm:ss.fff)"
foreach ($a in 'alt_tab','win','alt_f4') {
  $n=(ReadLog).Length
  & pwsh -NoProfile -File "$S\reg_keys.ps1" -Action $a | ForEach-Object { "$_ at $(Get-Date -Format HH:mm:ss.fff)" }
  Start-Sleep -Milliseconds 700
  "STATE after $a : $(State)"
  "fg_after_$a=$((& pwsh -NoProfile -File "$S\fg_state.ps1" | Out-String).Trim())"
  "process alive: $((Get-Process SunMoonLink -ErrorAction SilentlyContinue | Measure-Object).Count)"
  DumpLog "after $a" $n
}
Shot "${Prefix}_host_after_system_keys"

"--- C1 release: Ctrl+Alt+Enter at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 1000
"STATE after release: $(State)"
DumpLog 'C1 release' $n
Shot "${Prefix}_host_released"

"--- C2 restore (press again) at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 1000
"STATE after restore: $(State)"
DumpLog 'C2 restore' $n
Shot "${Prefix}_host_recaptured"

"--- C3 long press from locked (auto-repeat keydowns, 1200ms) at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\hotkey_hold.ps1" -Mode hold_rel -HoldMs 1200
Start-Sleep -Milliseconds 1000
"STATE after longpress: $(State)"
DumpLog 'C3 longpress-from-locked' $n
Shot "${Prefix}_host_after_longpress"

"--- C4 restore via single press then quick double press at $(Get-Date -Format HH:mm:ss.fff)"
$n=(ReadLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 900
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 200
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+ENTER' | Out-Null
Start-Sleep -Milliseconds 1100
"STATE after doublepress: $(State)"
DumpLog 'C4 single-restore-then-doublepress' $n
Shot "${Prefix}_host_after_doublepress"