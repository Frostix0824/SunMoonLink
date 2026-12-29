param(
  [string]$ModeLabel = '使用主控端鼠标',
  [string]$Prefix = 'k1',
  [string]$From = '1000,628',
  [string]$To = '1750,980',
  [int]$DurationMs = 320,
  [int]$RecSec = 6,
  [int]$Fps = 30,
  [string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab3-20261229.log"
)
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"; $screens = "$ev\screens"; $logs = "$ev\logs"
function State { node "$S\cdp.js" eval "(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;var lh=document.getElementById('lockHint');return JSON.stringify({mode:S.opts.mouseMode,disp:S.rd.dispMode,full:!!S.full,hud:s?s.hud:null,lockHint:lh?lh.textContent:''});})()" }
function ReadLog { $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
"## known-limitation drag attempt prefix=$Prefix mode=$ModeLabel $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
node "$S\set_mode.js" $ModeLabel | Out-Null
Start-Sleep -Milliseconds 700
& pwsh -NoProfile -File "$S\focus_inst.ps1"
Start-Sleep -Milliseconds 300
& pwsh -NoProfile -File "$S\input_client.ps1" -MoveTo $From -Steps 6 | Out-Null
Start-Sleep -Milliseconds 400
"STATE before drag: $(State)"
$ff=(Get-Command ffmpeg).Source
$mp4=Join-Path $screens "${Prefix}_drag_hostwin.mp4"
$nBefore=(ReadLog).Length
$tRec=(Get-Date).ToString('HH:mm:ss.fff')
$rec=Start-Process $ff -ArgumentList '-hide_banner','-loglevel','error','-y','-f','lavfi','-i',"ddagrab=output_idx=0:framerate=${Fps}:draw_mouse=1",'-filter_complex','[0:v]hwdownload,format=bgra,scale=1280:-1[v]','-map','[v]','-c:v','libx264','-preset','ultrafast','-crf','25','-t',"$RecSec",'-pix_fmt','yuv420p',$mp4 -PassThru -WindowStyle Hidden
Start-Sleep -Milliseconds 1300
$tDrag=(Get-Date).ToString('HH:mm:ss.fff')
$dr = & pwsh -NoProfile -File "$S\drag_window.ps1" -From $From -To $To -DurationMs $DurationMs 2>&1
$tDragEnd=(Get-Date).ToString('HH:mm:ss.fff')
"rec_start=$tRec drag_start=$tDrag drag_end=$tDragEnd"
$dr | ForEach-Object { "drag: $_" }
Start-Sleep -Milliseconds 900
"STATE after drag: $(State)"
$wait=0; while(-not $rec.HasExited -and $wait -lt 100){ Start-Sleep -Milliseconds 300; $wait++ }
"mp4=$((Get-Item $mp4).Length) bytes"
$l=ReadLog; $seg=$l[$nBefore..($l.Length-1)]
$seg | Where-Object { $_ -match '\[输入\]\[智能\]|画面内本机光标|主机光标|hud |进入锁定|退出锁定|\[模式\]|已发一次绝对|相对模式' } | Select-Object -Last 12 | ForEach-Object { "core: $_" }
