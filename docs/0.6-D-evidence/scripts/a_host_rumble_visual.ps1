# 0.6-D 实体手柄补验：A 机主机侧双马达震动可视化取证
# 对 Sunshine 的 ViGEm 虚拟 Xbox 360 控制器（XInput 槽位 0）调用 XInputSetState，
# 分阶段驱动左重（低频/左马达 low）与右强（高频/右马达 high），每个阶段窗体显示当前值并自动抓一张分段截图。
# 用法：pwsh -NoProfile -File .\a_host_rumble_visual.ps1 [-OutDir <dir>] [-LeadInSeconds 8] [-HoldSeconds 3]
param(
  [string]$OutDir = '',
  [int]$LeadInSeconds = 8,
  [int]$HoldSeconds = 3
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if (-not ('XInRumbleVisual06D' -as [type])) {
Add-Type @'
using System;using System.Runtime.InteropServices;
public class XInRumbleVisual06D {
  [StructLayout(LayoutKind.Sequential)] public struct VIB { public ushort wLeftMotorSpeed; public ushort wRightMotorSpeed; }
  [DllImport("xinput1_4.dll")] public static extern uint XInputSetState(uint idx, ref VIB v);
  public static uint Set(uint idx, ushort low, ushort high) { VIB v; v.wLeftMotorSpeed = low; v.wRightMotorSpeed = high; return XInputSetState(idx, ref v); }
}
'@
}
if (-not $OutDir) { $OutDir = Join-Path $env:LOCALAPPDATA 'Temp\sml-d\run_rumble_visual' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$LogFile = Join-Path $OutDir 'host_rumble_log.txt'
$sb = New-Object System.Text.StringBuilder
function Say([string]$s) {
  $line = ('{0} {1}' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $s)
  [void]$sb.AppendLine($line)
  Set-Content -LiteralPath $LogFile -Value $sb.ToString() -Encoding UTF8
}
function Shot([string]$name) {
  $b = New-Object System.Drawing.Bitmap($form.Width, $form.Height)
  $g = [System.Drawing.Graphics]::FromImage($b)
  $g.CopyFromScreen($form.Location, [System.Drawing.Point]::Empty, $form.Size)
  $p = Join-Path $OutDir $name
  $b.Save($p, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $b.Dispose()
  Say ('SHOT {0}' -f $name)
}

$form = New-Object System.Windows.Forms.Form
$form.Text = '0.6-D 双马达震动取证 - A 机 XInput 槽位 0 (ViGEm 虚拟 Xbox 360 手柄)'
$form.FormBorderStyle = 'FixedSingle'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(80, 80)
$form.Size = New-Object System.Drawing.Size(920, 400)
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::Black
$form.ForeColor = [System.Drawing.Color]::White

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = 'SunMoonLink 0.6-D 双马达震动取证   主机侧 XInputSetState(slot 0)'
$lblTitle.Font = New-Object System.Drawing.Font('Microsoft YaHei', 14, [System.Drawing.FontStyle]::Bold)
$lblTitle.ForeColor = [System.Drawing.Color]::White
$lblTitle.Location = New-Object System.Drawing.Point(20, 15)
$lblTitle.Size = New-Object System.Drawing.Size(880, 40)
$form.Controls.Add($lblTitle)

$lblPhase = New-Object System.Windows.Forms.Label
$lblPhase.Text = 'LEAD-IN 准备...'
$lblPhase.Font = New-Object System.Drawing.Font('Microsoft YaHei', 30, [System.Drawing.FontStyle]::Bold)
$lblPhase.ForeColor = [System.Drawing.Color]::Yellow
$lblPhase.Location = New-Object System.Drawing.Point(20, 70)
$lblPhase.Size = New-Object System.Drawing.Size(880, 80)
$form.Controls.Add($lblPhase)

$lblLow = New-Object System.Windows.Forms.Label
$lblLow.Text = 'low(低频=左握把/左重) = 0'
$lblLow.Font = New-Object System.Drawing.Font('Microsoft YaHei', 20, [System.Drawing.FontStyle]::Bold)
$lblLow.ForeColor = [System.Drawing.Color]::DeepSkyBlue
$lblLow.Location = New-Object System.Drawing.Point(40, 170)
$lblLow.Size = New-Object System.Drawing.Size(840, 50)
$form.Controls.Add($lblLow)

$lblHigh = New-Object System.Windows.Forms.Label
$lblHigh.Text = 'high(高频=右握把/右强) = 0'
$lblHigh.Font = New-Object System.Drawing.Font('Microsoft YaHei', 20, [System.Drawing.FontStyle]::Bold)
$lblHigh.ForeColor = [System.Drawing.Color]::OrangeRed
$lblHigh.Location = New-Object System.Drawing.Point(40, 230)
$lblHigh.Size = New-Object System.Drawing.Size(840, 50)
$form.Controls.Add($lblHigh)

$lblNote = New-Object System.Windows.Forms.Label
$lblNote.Text = '进程: L-ONLY(左) 3s -> 停 1s -> R-ONLY(右) 3s -> 停 1s -> BOTH(双) 2.2s -> 停'
$lblNote.Font = New-Object System.Drawing.Font('Microsoft YaHei', 11)
$lblNote.ForeColor = [System.Drawing.Color]::LightGray
$lblNote.Location = New-Object System.Drawing.Point(20, 315)
$lblNote.Size = New-Object System.Drawing.Size(880, 35)
$form.Controls.Add($lblNote)

$form.Show()
[System.Windows.Forms.Application]::DoEvents()
Say ('== A host rumble VISUAL test start host={0} leadIn={1}s hold={2}s ==' -f $env:COMPUTERNAME, $LeadInSeconds, $HoldSeconds)

function SetView([string]$phase, [int]$low, [int]$high) {
  $lblPhase.Text = $phase
  $lblLow.Text = ('low(低频=左握把/左重) = {0}' -f $low)
  $lblHigh.Text = ('high(高频=右握把/右强) = {0}' -f $high)
  [System.Windows.Forms.Application]::DoEvents()
}

function Hold([string]$phase, [uint16]$low, [uint16]$high, [int]$ms, [string]$shotName) {
  SetView $phase ([int]$low) ([int]$high)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $first = $true; $rc0 = 0; $shot = $false
  while ($sw.ElapsedMilliseconds -lt $ms) {
    $rc = [XInRumbleVisual06D]::Set(0, $low, $high)
    if ($first) { $rc0 = $rc; Say ('PHASE-START {0} XInputSetState(slot0, low={1}, high={2}) rc={3}' -f $phase, $low, $high, $rc); $first = $false }
    [System.Windows.Forms.Application]::DoEvents()
    if (-not $shot -and $sw.ElapsedMilliseconds -ge [Math]::Min(1500, [int]($ms * 0.55))) { Shot $shotName; $shot = $true }
    Start-Sleep -Milliseconds 80
  }
  Say ('PHASE-END   {0} duration={1}ms lastRc={2}' -f $phase, $sw.ElapsedMilliseconds, $rc0)
}

SetView 'LEAD-IN 准备（握稳手柄）' 0 0
Shot 'rumble_0_leadin.png'
Start-Sleep -Seconds $LeadInSeconds

Hold ('L-ONLY 左重/低频马达单独 low=65535 high=0') 65535 0 ($HoldSeconds * 1000) 'rumble_1_L_only.png'
SetView 'STOP low=0 high=0' 0 0
[void][XInRumbleVisual06D]::Set(0, 0, 0); Say 'STOP (low=0 high=0) 1000ms'; Start-Sleep -Milliseconds 1000

Hold ('R-ONLY 右强/高频马达单独 low=0 high=65535') 0 65535 ($HoldSeconds * 1000) 'rumble_2_R_only.png'
SetView 'STOP low=0 high=0' 0 0
[void][XInRumbleVisual06D]::Set(0, 0, 0); Say 'STOP (low=0 high=0) 1000ms'; Start-Sleep -Milliseconds 1000

Hold ('BOTH 双马达同时 low=65535 high=65535') 65535 65535 2200 'rumble_3_both.png'
SetView 'STOP low=0 high=0（测试结束）' 0 0
[void][XInRumbleVisual06D]::Set(0, 0, 0); Say 'STOP (low=0 high=0) 800ms'; Start-Sleep -Milliseconds 800
Shot 'rumble_4_stop_done.png'
Say '== A host rumble VISUAL test done =='
$form.Close()