# 0.6-D 实体手柄补验：A 机（被控端 PC-20260803HECV）主机侧 XInput 只读监视器
# 作用：开一个置顶监视窗口，实时读取 XInput 槽位 0（Sunshine 用 ViGEm 虚拟 Xbox 360 控制器落位的控制器），
#       只读显示 + 变化日志 + 检测到实体输入时自动对监视窗口抓屏（证明主机侧看到对应响应）。
# 不调用 XInputSetState，不注入任何输入。
# 用法：pwsh -NoProfile -File .\a_host_xinput_viewer.ps1 -OutDir <目录> -Seconds 150
param(
  [Parameter(Mandatory=$true)][string]$OutDir,
  [int]$Seconds = 150
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$shotDir = Join-Path $OutDir 'screens'
New-Item -ItemType Directory -Force -Path $shotDir | Out-Null
$logPath = Join-Path $OutDir 'host_xinput_log.txt'
$log = New-Object System.IO.StreamWriter($logPath, $false, [System.Text.UTF8Encoding]::new($false))
$log.AutoFlush = $true

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if (-not ('XInView06DState' -as [type])) {
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class XInView06DState {
  public uint Rc; public bool Connected; public uint Packet; public ushort Buttons; public byte LT; public byte RT; public short LX; public short LY; public short RX; public short RY;
  public static XInView06DState Poll(uint idx) {
    var s = new XInView06DState();
    GP g; uint rc = XInputGetState(idx, out g); s.Rc = rc;
    if (rc == 0) { s.Connected = true; s.Packet = g.dwPacketNumber; s.Buttons = g.wButtons; s.LT = g.bLeftTrigger; s.RT = g.bRightTrigger; s.LX = g.sThumbLX; s.LY = g.sThumbLY; s.RX = g.sThumbRX; s.RY = g.sThumbRY; }
    return s;
  }
  [StructLayout(LayoutKind.Sequential)] public struct GP { public uint dwPacketNumber; public ushort wButtons; public byte bLeftTrigger; public byte bRightTrigger; public short sThumbLX; public short sThumbLY; public short sThumbRX; public short sThumbRY; }
  [DllImport("xinput1_4.dll")] public static extern uint XInputGetState(uint idx, out GP st);
}
'@
}

$btnMap = @(
  @(0x0001,'D-UP'), @(0x0002,'D-DOWN'), @(0x0004,'D-LEFT'), @(0x0008,'D-RIGHT'),
  @(0x0010,'START'), @(0x0020,'BACK'), @(0x0040,'LS'), @(0x0080,'RS'),
  @(0x0100,'LB'), @(0x0200,'RB'), @(0x1000,'A'), @(0x2000,'B'), @(0x4000,'X'), @(0x8000,'Y')
)
function Get-BtnNames([int]$b) {
  $names = @()
  foreach ($m in $btnMap) { if (($b -band $m[0]) -ne 0) { $names += $m[1] } }
  return ($names -join '+')
}
function Get-BtnFileKey([int]$bit) {
  switch ($bit) {
    0x0001 { 'dpad_UP' } 0x0002 { 'dpad_DOWN' } 0x0004 { 'dpad_LEFT' } 0x0008 { 'dpad_RIGHT' }
    0x0010 { 'btn_START' } 0x0020 { 'btn_BACK' } 0x0040 { 'btn_LS' } 0x0080 { 'btn_RS' }
    0x0100 { 'btn_LB' } 0x0200 { 'btn_RB' } 0x1000 { 'btn_A' } 0x2000 { 'btn_B' } 0x4000 { 'btn_X' } 0x8000 { 'btn_Y' }
    default { ('btn_0x{0:X4}' -f $bit) }
  }
}

$form = New-Object System.Windows.Forms.Form
$form.Text = 'SunMoonLink 0.6-D · A 机主机侧 XInput 监视（XInput 槽位 0 / Sunshine 虚拟 Xbox 360 控制器）'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(60, 60)
$form.Size = New-Object System.Drawing.Size(1020, 560)
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::White
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false

function Add-Lbl($text, $x, $y, $size, $bold, $color) {
  $l = New-Object System.Windows.Forms.Label
  $l.Text = $text
  $l.Location = New-Object System.Drawing.Point($x, $y)
  $l.AutoSize = $true
  $l.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', $size, $(if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }))
  $l.ForeColor = $color
  $form.Controls.Add($l)
  return $l
}
$dark = [System.Drawing.Color]::FromArgb(25, 25, 25)
$blue = [System.Drawing.Color]::FromArgb(0, 80, 180)
$red = [System.Drawing.Color]::FromArgb(180, 30, 30)
$gray = [System.Drawing.Color]::FromArgb(110, 110, 110)

$lblTitle = Add-Lbl 'SunMoonLink 0.6-D 实体手柄补验 · A 机主机侧（被控端 PC-20260803HECV）' 20 12 15 $true $dark
$lblSlot  = Add-Lbl 'XInput 槽位 0：等待客户端连接（尚未创建虚拟控制器）' 20 60 13 $false $blue
$lblBtn   = Add-Lbl '按键：0x0000' 20 100 24 $true $dark
$lblTrig  = Add-Lbl '扳机：LT=0  RT=0' 20 160 22 $true $dark
$lblLS    = Add-Lbl '左摇杆：X=0  Y=0' 20 215 22 $true $dark
$lblRS    = Add-Lbl '右摇杆：X=0  Y=0' 20 265 22 $true $dark
$lblDetail= Add-Lbl '按键名：-' 20 325 14 $false $dark
$lblLast  = Add-Lbl '最近变化：-' 20 375 13 $false $red
$lblHint  = Add-Lbl '只读监视：本窗口不注入输入、不调用震动；数据来自 Sunshine 落位的 XInput 槽位 0。' 20 430 11 $false $gray
$lblTime  = Add-Lbl '' 20 470 12 $true $blue

$script:started = Get-Date
$script:prev = $null
$script:savedShots = @{}
$script:lastChange = '（无）'
$script:stateChanges = 0

$log.WriteLine(('== A host XInput viewer start {0} host={1} ==' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $env:COMPUTERNAME))

function Save-Shot([string]$name) {
  if ($script:savedShots.ContainsKey($name)) { return }
  $path = Join-Path $shotDir ($name + '.png')
  try {
    $form.Refresh()
    Start-Sleep -Milliseconds 60
    $bmp = New-Object System.Drawing.Bitmap $form.Width, $form.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($form.Location.X, $form.Location.Y, 0, 0, (New-Object System.Drawing.Size($form.Width, $form.Height)))
    $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $script:savedShots[$name] = $path
    $log.WriteLine(('{0} SHOT {1}.png' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $name))
  } catch {
    $log.WriteLine(('{0} SHOT-ERR {1} {2}' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $name, $_.Exception.Message))
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 30
$timer.Add_Tick({
  try {
    $now = Get-Date
    $st = [XInView06DState]::Poll(0)
    $elapsed = ($now - $script:started).TotalSeconds
    $lblTime.Text = ('已运行 {0:N0}s / 计划 {1}s  ·  状态变化次数 {2}' -f $elapsed, $Seconds, $script:stateChanges)

    if (-not $st.Connected) {
      if ($null -eq $script:prev -or $script:prev.Connected) {
        $log.WriteLine(('{0} XINPUT0 rc={1} NOT-CONNECTED' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $st.Rc))
        $lblSlot.Text = ('XInput 槽位 0：未连接（rc={0}，等待串流建立虚拟控制器）' -f $st.Rc)
        $lblSlot.ForeColor = $red
      }
      $script:prev = $st
    } else {
      $p = $script:prev
      $changed = ($null -eq $p) -or (-not $p.Connected) -or ($p.Packet -ne $st.Packet) -or ($p.Buttons -ne $st.Buttons) -or ($p.LT -ne $st.LT) -or ($p.RT -ne $st.RT) -or ($p.LX -ne $st.LX) -or ($p.LY -ne $st.LY) -or ($p.RX -ne $st.RX) -or ($p.RY -ne $st.RY)
      if ($changed) {
        $script:stateChanges++
        $names = Get-BtnNames ([int]$st.Buttons)
        if (-not $names) { $names = '-' }
        $ts = [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz')
        $feats = @()
        $log.WriteLine(('{0} XINPUT0 pkt={1} buttons=0x{2:X4} lt={3} rt={4} lx={5} ly={6} rx={7} ry={8} names=[{9}]' -f $ts, $st.Packet, $st.Buttons, $st.LT, $st.RT, $st.LX, $st.LY, $st.RX, $st.RY, $names))
        $lblSlot.Text = ('XInput 槽位 0：已连接（Sunshine ViGEm 虚拟 Xbox 360 控制器，rc=0，pkt={0}）' -f $st.Packet)
        $lblSlot.ForeColor = $blue
        $lblBtn.Text = ('按键：0x{0:X4}' -f $st.Buttons)
        $lblTrig.Text = ('扳机：LT={0}  RT={1}' -f $st.LT, $st.RT)
        $lblLS.Text = ('左摇杆：X={0}  Y={1}' -f $st.LX, $st.LY)
        $lblRS.Text = ('右摇杆：X={0}  Y={1}' -f $st.RX, $st.RY)
        $lblDetail.Text = ('按键名：{0}' -f $names)
        $lblLast.Text = ('最近变化：{0}  buttons=0x{1:X4} LT={2} RT={3} LS=({4},{5}) RS=({6},{7})' -f $now.ToString('HH:mm:ss.fff'), $st.Buttons, $st.LT, $st.RT, $st.LX, $st.LY, $st.RX, $st.RY)

        if ($null -eq $p) { $pb = 0; $p = $st } else { $pb = [int]$p.Buttons }
        $nb = [int]$st.Buttons
        $newBits = $nb -band (-bnot $pb)
        if ($newBits -ne 0) {
          foreach ($m in $btnMap) {
            if (($newBits -band $m[0]) -ne 0) {
              $k = Get-BtnFileKey ([int]$m[0]); $feats += $m[1]
              Save-Shot ('host_input_' + $k)
            }
          }
        }
        if ($st.LT -gt 80) { $feats += 'LT'; Save-Shot 'host_input_trigger_LT' }
        if ($st.RT -gt 80) { $feats += 'RT'; Save-Shot 'host_input_trigger_RT' }
        if ($st.LX -lt -12000) { $feats += 'LS-LEFT'; Save-Shot 'host_input_lstick_LEFT' }
        if ($st.LX -gt 12000) { $feats += 'LS-RIGHT'; Save-Shot 'host_input_lstick_RIGHT' }
        if ($st.LY -gt 12000) { $feats += 'LS-UP'; Save-Shot 'host_input_lstick_UP' }
        if ($st.LY -lt -12000) { $feats += 'LS-DOWN'; Save-Shot 'host_input_lstick_DOWN' }
        if ($st.RX -lt -12000) { $feats += 'RS-LEFT'; Save-Shot 'host_input_rstick_LEFT' }
        if ($st.RX -gt 12000) { $feats += 'RS-RIGHT'; Save-Shot 'host_input_rstick_RIGHT' }
        if ($st.RY -gt 12000) { $feats += 'RS-UP'; Save-Shot 'host_input_rstick_UP' }
        if ($st.RY -lt -12000) { $feats += 'RS-DOWN'; Save-Shot 'host_input_rstick_DOWN' }
        if ($feats.Count -gt 0) { $log.WriteLine(('{0} FEATURE {1}' -f $ts, ($feats -join ','))) }
        if ($null -eq $script:prev) { $script:prev = $st } else { $script:prev = $st }
      }
    }
    if ($elapsed -ge $Seconds) {
      $timer.Stop()
      $log.WriteLine(('== A host XInput viewer stop {0} stateChanges={1} shots={2} ==' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $script:stateChanges, $script:savedShots.Count))
      $log.Flush(); $log.Close()
      $form.Close()
    }
  } catch {
    $log.WriteLine(('{0} TICK-ERR {1}' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $_.Exception.Message))
  }
})

$form.Add_Shown({ $timer.Start() })
$form.Add_FormClosed({ try { if ($log -and $null -ne $log.BaseStream) { $log.Flush() } } catch {} })
[void][System.Windows.Forms.Application]::Run($form)