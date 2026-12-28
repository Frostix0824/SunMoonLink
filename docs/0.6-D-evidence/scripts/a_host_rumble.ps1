# 0.6-D 实体手柄补验：A 机主机侧双马达震动触发器
# 在 A 机对 Sunshine 的 ViGEm 虚拟 Xbox 360 控制器（XInput 槽位 0）调用 XInputSetState，
# 分阶段驱动左重（低频/左马达）与右强（高频/右马达）：
#   LEAD  -> 左马达单独（low=65535, high=0） -> 停 -> 右马达单独（low=0, high=65535） -> 停 -> 双马达（65535,65535） -> 停
# 该调用在主机侧会使 Sunshine 把震动回调发给客户端，客户端 core 再调用实体手柄 SDL_GameControllerRumble。
# 用法：pwsh -NoProfile -File .\a_host_rumble.ps1 [-LogFile <txt>] [-LeadInSeconds 8] [-HoldSeconds 3]
param(
  [string]$LogFile = '',
  [int]$LeadInSeconds = 8,
  [int]$HoldSeconds = 3
)
$ErrorActionPreference = 'Stop'
if (-not ('XInRumble06D' -as [type])) {
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class XInRumble06D {
  [StructLayout(LayoutKind.Sequential)] public struct VIB { public ushort wLeftMotorSpeed; public ushort wRightMotorSpeed; }
  [DllImport("xinput1_4.dll")] public static extern uint XInputSetState(uint idx, ref VIB v);
  public static uint Set(uint idx, ushort low, ushort high) { VIB v; v.wLeftMotorSpeed = low; v.wRightMotorSpeed = high; return XInputSetState(idx, ref v); }
}
'@
}
if (-not $LogFile) { $LogFile = Join-Path $env:LOCALAPPDATA ('Temp\sml-d\host_rumble_log.txt') }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LogFile) | Out-Null
$sb = New-Object System.Text.StringBuilder
function Say([string]$s) {
  $line = ('{0} {1}' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $s)
  Write-Output $line
  [void]$sb.AppendLine($line)
  Set-Content -LiteralPath $LogFile -Value $sb.ToString() -Encoding UTF8
}

Say ('== A host rumble test start host={0} leadIn={1}s hold={2}s ==' -f $env:COMPUTERNAME, $LeadInSeconds, $HoldSeconds)
Say ('LEAD-IN {0}s : 请握稳 FROSTIX 的实体手柄，先不要碰按键；稍后手柄会震动' -f $LeadInSeconds)
Start-Sleep -Seconds $LeadInSeconds

function Hold([string]$phase, [uint16]$low, [uint16]$high, [int]$ms) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $first = $true; $rc0 = 0
  while ($sw.ElapsedMilliseconds -lt $ms) {
    $rc = [XInRumble06D]::Set(0, $low, $high)
    if ($first) { $rc0 = $rc; Say ('PHASE-START {0} XInputSetState(slot0, low={1}, high={2}) rc={3}' -f $phase, $low, $high, $rc); $first = $false }
    Start-Sleep -Milliseconds 120
  }
  Say ('PHASE-END   {0} duration={1}ms lastRc={2}' -f $phase, $sw.ElapsedMilliseconds, $rc0)
}

Hold 'L-ONLY (左重/低频马达单独, low=65535 high=0)' 65535 0 ($HoldSeconds * 1000)
[void][XInRumble06D]::Set(0, 0, 0); Say 'STOP (low=0 high=0) 1000ms'; Start-Sleep -Milliseconds 1000
Hold 'R-ONLY (右强/高频马达单独, low=0 high=65535)' 0 65535 ($HoldSeconds * 1000)
[void][XInRumble06D]::Set(0, 0, 0); Say 'STOP (low=0 high=0) 1000ms'; Start-Sleep -Milliseconds 1000
Hold 'BOTH (双马达同时, low=65535 high=65535)' 65535 65535 2200
[void][XInRumble06D]::Set(0, 0, 0); Say 'STOP (low=0 high=0) 800ms'; Start-Sleep -Milliseconds 800
Say '== A host rumble test done =='