# 0.6-D 实体手柄补验：A 机主机侧快照（只读）
# 设备（ViGEm/Xbox）+ XInput 槽位 0-3 + sunshine.log 的控制器行
param([string]$OutFile = '', [int]$SunshineTailLines = 60)
$ErrorActionPreference = 'Stop'
if (-not ('XInInfo06D' -as [type])) {
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class XInInfo06D {
  [StructLayout(LayoutKind.Sequential)] public struct GP { public uint dwPacketNumber; public ushort wButtons; public byte bLeftTrigger; public byte bRightTrigger; public short sThumbLX; public short sThumbLY; public short sThumbRX; public short sThumbRY; }
  [DllImport("xinput1_4.dll")] public static extern uint XInputGetState(uint idx, out GP st);
  public static string Read(uint i){ GP g; uint rc = XInputGetState(i, out g); if(rc!=0) return "idx="+i+" rc="+rc; return "idx="+i+" rc=0 pkt="+g.dwPacketNumber+" buttons=0x"+g.wButtons.ToString("X4")+" lt="+g.bLeftTrigger+" rt="+g.bRightTrigger+" lx="+g.sThumbLX+" ly="+g.sThumbLY+" rx="+g.sThumbRX+" ry="+g.sThumbRY; }
}
'@
}
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add(('== A host PC-20260803HECV snapshot {0} ==' -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz')))
$lines.Add('== ViGEm/Xbox PnP devices ==')
Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -in @('XnaComposite','HIDClass','System','USB') -and ($_.Name -match 'Xbox|XBOX|手柄|game controller|ViGEm|Nefarius') } | Sort-Object PNPClass, Name | ForEach-Object { $lines.Add(('Status={0} ErrCode={1} Class={2} Name={3} Instance={4}' -f $_.Status, $_.ConfigManagerErrorCode, $_.PNPClass, $_.Name, $_.DeviceID)) }
$lines.Add('== XInputGetState slots 0-3 ==')
0..3 | ForEach-Object { $lines.Add([XInInfo06D]::Read([uint32]$_)) }
$slog = 'C:\Program Files\SunMoonLink\config\sunshine.log'
if (Test-Path $slog) {
  $lines.Add('== sunshine.log controller/gamepad lines (last 30) ==')
  Get-Content $slog -Tail 4000 -ErrorAction SilentlyContinue | Select-String -Pattern 'Controller arrival|Controller removal|Gamepad \d|Gamepad mode|rumble|Rumble' | Select-Object -Last 30 | ForEach-Object { $lines.Add($_.Line) }
}
$txt = ($lines -join "`r`n")
if ($OutFile) { Set-Content -LiteralPath $OutFile -Value $txt -Encoding UTF8 }
Write-Output $txt