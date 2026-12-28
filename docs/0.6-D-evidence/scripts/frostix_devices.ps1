# 0.6-D 实体手柄补验：FROSTIX 侧手柄相关设备 + XInput 状态快照（只读）
# 用法：pwsh -NoProfile -File .\frostix_devices.ps1 [-Tag before|after]
param([string]$Tag = 'snapshot')
$ErrorActionPreference = 'Stop'
Write-Output ("== FROSTIX gamepad-related PnP devices / XInput  ({0}, tag={1}) ==" -f [DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz'), $Tag)
Write-Output ("host={0} user={1}" -f $env:COMPUTERNAME, [Security.Principal.WindowsIdentity]::GetCurrent().Name)
Write-Output "== PnP (Win32_PnPEntity, class in XnaComposite/HIDClass/System/USB/Keyboard, name match 手柄|Xbox|XBOX|game controller|Gamepad|GeniTech|ViGEm|Nefarius) =="
Get-CimInstance Win32_PnPEntity |
  Where-Object { $_.PNPClass -in @('XnaComposite','HIDClass','System','USB','Keyboard') -and ($_.Name -match '手柄|Xbox|XBOX|game controller|Gamepad|GeniTech|ViGEm|Nefarius') } |
  Sort-Object PNPClass, Name |
  ForEach-Object { "Status={0} ErrCode={1} Class={2} Name={3} Instance={4}" -f $_.Status, $_.ConfigManagerErrorCode, $_.PNPClass, $_.Name, $_.DeviceID }
Write-Output "== Root devices (status/present) =="
foreach ($id in @('ROOT\GENITECH_VIRTUAL_GAMEPAD_DEVICE\0000','ROOT\SYSTEM\0001','USB\VID_413D&PID_2104\6&2F625D12&0&1')) {
  $d = Get-PnpDevice -InstanceId $id -ErrorAction SilentlyContinue
  if ($d) {
    $kids = (Get-PnpDeviceProperty -InstanceId $id -KeyName 'DEVPKEY_Device_Children' -ErrorAction SilentlyContinue).Data
    $kn = if ($kids) { ($kids | Measure-Object).Count } else { 0 }
    "Instance={0} Friendly={1} Status={2} Class={3} Problem={4} Present={5} Children={6}" -f $d.InstanceId, $d.FriendlyName, $d.Status, $d.Class, $d.Problem, $d.Present, $kn
  }
  else { "Instance={0} <not found>" -f $id }
}
$drv = Get-CimInstance Win32_SystemDriver | Where-Object { $_.Name -match 'ViGEm|Geni' }
foreach ($x in $drv) { "Driver={0} State={1} StartMode={2} DisplayName={3}" -f $x.Name, $x.State, $x.StartMode, $x.DisplayName }
Write-Output "== XInputGetState slots 0-3 (xinput1_4.dll) =="
if (-not ('XInProbe06D' -as [type])) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class XInProbe06D {
  [StructLayout(LayoutKind.Sequential)] public struct GP { public uint dwPacketNumber; public ushort wButtons; public byte bLeftTrigger; public byte bRightTrigger; public short sThumbLX; public short sThumbLY; public short sThumbRX; public short sThumbRY; }
  [DllImport("xinput1_4.dll")] public static extern uint XInputGetState(uint idx, out GP st);
  public static string Read(uint i){ GP g; uint rc = XInputGetState(i, out g); if(rc!=0) return "idx="+i+" rc="+rc; return "idx="+i+" rc=0 pkt="+g.dwPacketNumber+" buttons=0x"+g.wButtons.ToString("X4")+" lt="+g.bLeftTrigger+" rt="+g.bRightTrigger+" lx="+g.sThumbLX+" ly="+g.sThumbLY+" rx="+g.sThumbRX+" ry="+g.sThumbRY; }
}
'@
}
0..3 | ForEach-Object { [XInProbe06D]::Read([uint32]$_) }