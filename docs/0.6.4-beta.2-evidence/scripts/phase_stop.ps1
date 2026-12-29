param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab1-20261229.log", [string]$Prefix = 'e_host', [switch]$ExpectLockedTag)
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"; $screens = "$ev\screens"
$appLog = "$env:APPDATA\SunMoonLink\logs\app-20261229.log"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="$screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
function ReadLog($p){ if(-not (Test-Path $p)){ return @() }; $fs=[IO.File]::Open($p,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Tabs { node "$S\cdp.js" eval "(function(){try{return JSON.stringify({tabs:S.tabs.map(function(t){return {id:t.id,dev:t.dev};}),active:S.active,remote:S.remote,view:S.view,toast:(document.querySelector('.toast')||{}).textContent||'',modal:(document.querySelector('.modal')||{}).textContent||''});}catch(e){return 'ERR '+e;}})()" }
"## stop-hotkey phase prefix=$Prefix $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') log=$TabLog"
"STATE before stop: $(node "$S\cdp.js" eval "(function(){var t=curTab();var s=t?sessOf(t.id):null;return JSON.stringify({view:S.view,mode:S.opts.mouseMode,hud:s?s.hud:null});})()")"
Shot "${Prefix}_before_tab"
"tabs_before=$(Tabs)"
$nCore=(ReadLog $TabLog).Length
$nApp=(ReadLog $appLog).Length
& pwsh -NoProfile -File "$S\send_keys.ps1" -Keys 'CTRL+ALT+SHIFT+Q' | ForEach-Object { "$_ at $(Get-Date -Format HH:mm:ss.fff)" }
Start-Sleep -Milliseconds 1200
Shot "${Prefix}_after_tab"
Start-Sleep -Seconds 4
Shot "${Prefix}_after_4s"
"tabs_after=$(Tabs)"
"---- core log from $nCore ----"
$l=ReadLog $TabLog; for($i=$nCore;$i -lt $l.Length;$i++){ if($l[$i] -match 'EVT user-stop|停流|断开|退出|关闭|reconnect|自动重连|hud |解锁|本地光标|EVT '){ $l[$i] } }; "total=$($l.Length)"
"---- app log from $nApp ----"
$a=ReadLog $appLog; for($i=$nApp;$i -lt $a.Length;$i++){ if($a[$i] -match 'render:stop|render:mount|自动重连|render:mount 拉起|render:open|tab'){ $a[$i] } }; "total=$($a.Length)"
"---- processes ----"; (Get-Process SunMoonLink,smcore -ErrorAction SilentlyContinue | Select-Object Id,ProcessName | Format-Table -AutoSize | Out-String).Trim()