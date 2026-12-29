param([string]$TabLog = "$env:APPDATA\SunMoonLink\logs\core-tab3-20261229.log", [string]$Prefix = 's1')
$ErrorActionPreference = 'Stop'
$ev = 'D:\dev\SunMoonLink\docs\0.6.4-beta.2-evidence'; $S = "$ev\scripts"; $screens = "$ev\screens"; $logs = "$ev\logs"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function State { node "$S\cdp.js" eval "(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;var lh=document.getElementById('lockHint');return JSON.stringify({view:S.view,mode:S.opts.mouseMode,disp:S.rd.dispMode,full:!!S.full,hud:s?s.hud:null,lockHint:lh?lh.textContent:''});})()" }
function ReadLog { if(-not (Test-Path $TabLog)){return @()}; $fs=[IO.File]::Open($TabLog,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
"## Host fast-move 30s recording $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') log=$TabLog"
node "$S\set_mode.js" "使用被控端鼠标" | Out-Null
node "$S\cdp.js" eval "setDispMode('无边框全屏').then(function(){return 'disp_ok';})"
Start-Sleep -Milliseconds 1800
& pwsh -NoProfile -File "$S\focus_inst.ps1"
Start-Sleep -Milliseconds 400
& pwsh -NoProfile -File "$S\input_client.ps1" -MoveTo 1280,748 -Steps 6 -Click | Out-Null
Start-Sleep -Milliseconds 900
"STATE locked: $(State)"
$nBefore=(ReadLog).Length
$ff=(Get-Command ffmpeg).Source
$mp4=Join-Path $screens "${Prefix}_after_host_fastmove_fullscreen_30s.mp4"
$rec=Start-Process $ff -ArgumentList '-hide_banner','-loglevel','error','-y','-f','lavfi','-i','ddagrab=output_idx=0:framerate=15:draw_mouse=1','-filter_complex','[0:v]hwdownload,format=bgra,scale=1280:-1[v]','-map','[v]','-c:v','libx264','-preset','ultrafast','-crf','30','-t','36','-pix_fmt','yuv420p',$mp4 -PassThru -WindowStyle Hidden
"record_start=$(Get-Date -Format 'HH:mm:ss.fff')"
$csv=Join-Path $logs "${Prefix}_cursorinfo.csv"
$poll=Start-Process pwsh -ArgumentList @('-NoProfile','-File',"$S\cursor_poll.ps1",'-Out',$csv,'-DurationSec','35') -PassThru -WindowStyle Hidden
Start-Sleep -Milliseconds 1500
$fmOut = & pwsh -NoProfile -File "$S\fast_move.ps1" -DurationSec 30 2>&1
$fmOut | Set-Content (Join-Path $logs "${Prefix}_fastmove.txt") -Encoding utf8
$fmOut | ForEach-Object { $_ }
Start-Sleep -Milliseconds 500
$wait=0; while(-not $rec.HasExited -and $wait -lt 150){ Start-Sleep -Milliseconds 300; $wait++ }
"record_end=$(Get-Date -Format 'HH:mm:ss.fff') mp4_bytes=$((Get-Item $mp4).Length)"
$wait=0; while(-not $poll.HasExited -and $wait -lt 80){ Start-Sleep -Milliseconds 300; $wait++ }
$l=ReadLog; $seg=$l[$nBefore..($l.Length-1)]
$seg | Set-Content (Join-Path $logs "${Prefix}_after_core_segment.txt") -Encoding utf8
$evs=$seg | Where-Object { $_ -match '画面内本机光标|\[输入\] 绝对模式|hud |进入锁定|退出锁定' }
"核心段 lines=$nBefore..$($l.Length-1) total=$($l.Length)"
"cursor_event_lines=$(@($seg | Where-Object { $_ -match '画面内本机光标' }).Count) restore_count=$(@($seg | Where-Object { $_ -match '画面内本机光标 恢复' }).Count) hide_count=$(@($seg | Where-Object { $_ -match '画面内本机光标 隐藏' }).Count)"
$seg | Where-Object { $_ -match '\[输入\] 绝对模式|键盘 \|' } | Select-Object -Last 4
"STATE end: $(State)"
"csv lines=$((Get-Content $csv | Measure-Object).Count)"