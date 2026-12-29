# 0.6.4-出包 evidence: one cell of the drag matrix on the client (FROSTIX) side.
# Usage: pwsh -File matrix_cell.ps1 -Cell "np_full_client" -ModeLabel "使用主控端鼠标" -Disp full -FromHost "520,166" -ToHost "870,426"
param(
  [Parameter(Mandatory=$true)][string]$Cell,
  [Parameter(Mandatory=$true)][string]$ModeLabel,
  [Parameter(Mandatory=$true)][string]$Disp,      # full | window
  [Parameter(Mandatory=$true)][string]$FromHost,  # host desktop coords x,y
  [Parameter(Mandatory=$true)][string]$ToHost
)
$ErrorActionPreference = 'Stop'
Set-Location D:\dev\SunMoonLink
$env:CDP_PORT = '9333'
$sc = 'docs\0.6.4-evidence\scripts'
$log = 'docs\0.6.4-evidence\logs\matrix.txt'
$core = "$env:APPDATA\SunMoonLink\logs\core-tab1-20261229.log"
$ff = (Get-Command ffmpeg).Source
$screens = 'D:\dev\SunMoonLink\docs\0.6.4-evidence\screens'
$st = '(function(){var t=curTab();var s=t?sessOf(t.id):null;var lh=document.getElementById("lockHint");return {mode:S.opts.mouseMode,disp:S.rd.dispMode,full:!!S.full,online:t?t.online:null,hud:s?s.hud:null,lockHint:lh?lh.textContent:""};})()'

Add-Content -Path $log -Encoding utf8 -Value ""
Add-Content -Path $log -Encoding utf8 -Value ("=== CELL " + $Cell + " | mode=" + $ModeLabel + " disp=" + $Disp + " hostDrag=" + $FromHost + "->" + $ToHost + " | " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
$r = node "$sc\set_mode.js" $ModeLabel 2>&1 | Out-String
Add-Content -Path $log -Encoding utf8 -Value ("set_mode: " + $r.Trim())
$dispLabel = if ($Disp -eq 'full') { '无边框全屏' } else { '窗口' }
$r = node "$sc\cdp.js" eval ("setDispMode('" + $dispLabel + "').then(function(){return 'disp_ok';})") 2>&1 | Out-String
Add-Content -Path $log -Encoding utf8 -Value ("set_disp: " + $r.Trim())
Start-Sleep -Milliseconds 1600
Add-Content -Path $log -Encoding utf8 -Value ("state_before: " + ((node "$sc\cdp.js" eval $st 2>&1) | Out-String).Trim())
Start-Sleep -Milliseconds 400
$fg = pwsh -NoProfile -File "$sc\focus_other.ps1" -Proc SunMoonLink 2>&1 | Out-String
Add-Content -Path $log -Encoding utf8 -Value ("focus: " + $fg.Trim())
# mapping from latest rectcheck line
$rc = (Select-String -Path $core -Pattern 'rectcheck page=.* ours=\((\d+),(\d+) (\d+)x(\d+)\)' | Select-Object -Last 1).Matches[0]
$ox = [int]$rc.Groups[1].Value; $oy = [int]$rc.Groups[2].Value; $rw = [int]$rc.Groups[3].Value; $rh = [int]$rc.Groups[4].Value
Add-Content -Path $log -Encoding utf8 -Value ("rectcheck_ours: $ox,$oy ${rw}x${rh}")
function MapPt([string]$p) {
  $a = $p -split ','
  $hx = [double]$a[0]; $hy = [double]$a[1]
  $cx = [math]::Round($ox + $hx * $rw / 2560.0)
  $cy = [math]::Round($oy + $hy * $rh / 1440.0)
  return "$cx,$cy"
}
$cf = MapPt $FromHost
$ct = MapPt $ToHost
Add-Content -Path $log -Encoding utf8 -Value ("clientDrag: $cf -> $ct")
# put the pointer inside the picture (no click) so absolute input is in picture
$mid = MapPt '1800,300'
pwsh -NoProfile -File "$sc\input_client.ps1" -MoveTo "$mid" -Steps 8 | Out-Null
Start-Sleep -Milliseconds 300
$lineBefore = (Get-Content $core).Count
$mp4 = Join-Path $screens ("m_" + $Cell + ".mp4")
$rec = Start-Process $ff -ArgumentList '-hide_banner','-loglevel','error','-y','-f','lavfi','-i','ddagrab=output_idx=0:framerate=15:draw_mouse=1','-filter_complex','[0:v]hwdownload,format=bgra,scale=1280:-1[v]','-map','[v]','-c:v','libx264','-preset','ultrafast','-crf','30','-t','8','-pix_fmt','yuv420p',$mp4 -PassThru -WindowStyle Hidden
Add-Content -Path $log -Encoding utf8 -Value ("core_line_before: $lineBefore ; record_start=" + (Get-Date -Format 'HH:mm:ss.fff'))
Start-Sleep -Milliseconds 1300
$dr = pwsh -NoProfile -File "$sc\drag_window.ps1" -From $cf -To $ct -DurationMs 1800 2>&1 | Out-String
Add-Content -Path $log -Encoding utf8 -Value ("drag: " + ($dr -replace '\r?\n',' | ').Trim())
Add-Content -Path $log -Encoding utf8 -Value ("drag_end=" + (Get-Date -Format 'HH:mm:ss.fff'))
Start-Sleep -Milliseconds 900
Add-Content -Path $log -Encoding utf8 -Value ("state_after: " + ((node "$sc\cdp.js" eval $st 2>&1) | Out-String).Trim())
$wait = 0
while (-not $rec.HasExited -and $wait -lt 120) { Start-Sleep -Milliseconds 300; $wait++ }
Add-Content -Path $log -Encoding utf8 -Value ("mp4: " + $(if (Test-Path $mp4) { (Get-Item $mp4).Length }) + " B")
$lineAfter = (Get-Content $core).Count
Add-Content -Path $log -Encoding utf8 -Value ("core_line_after: $lineAfter")
$seg = Get-Content $core | Select-Object -Skip $lineBefore -First ($lineAfter - $lineBefore)
$ev = $seg | Where-Object { $_ -match '画面内本机光标|主机光标|hud |mouseMode|进入锁定|退出锁定|\[模式\]|智能\] decision|已发一次绝对' }
if ($ev) { Add-Content -Path $log -Encoding utf8 -Value ("core_events:"); $ev | ForEach-Object { Add-Content -Path $log -Encoding utf8 -Value ("  " + $_) } }
else { Add-Content -Path $log -Encoding utf8 -Value "core_events: (none)" }