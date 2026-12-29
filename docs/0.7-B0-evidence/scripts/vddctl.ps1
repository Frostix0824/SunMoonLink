param(
  [Parameter(Mandatory = $true)][ValidateSet('PING', 'COMMAND')][string]$Action,
  [string]$Command = ''
)
$ErrorActionPreference = 'Stop'
if (-not ('B0VddNative' -as [type])) {
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class B0VddNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct SP_DEVICE_INTERFACE_DATA {
    public int cbSize;
    public Guid InterfaceClassGuid;
    public int Flags;
    public IntPtr Reserved;
  }
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr SetupDiGetClassDevsW(ref Guid ClassGuid, string Enumerator, IntPtr hwndParent, int Flags);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool SetupDiEnumDeviceInterfaces(IntPtr DeviceInfoSet, IntPtr DeviceInfoData, ref Guid InterfaceClassGuid, int MemberIndex, ref SP_DEVICE_INTERFACE_DATA DeviceInterfaceData);
  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr DeviceInfoSet, ref SP_DEVICE_INTERFACE_DATA DeviceInterfaceData, IntPtr DeviceInterfaceDetailData, int DeviceInterfaceDetailDataSize, out int RequiredSize, IntPtr DeviceInfoData);
  [DllImport("setupapi.dll", SetLastError = true)]
  public static extern bool SetupDiDestroyDeviceInfoList(IntPtr DeviceInfoSet);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode, byte[] lpInBuffer, int nInBufferSize, byte[] lpOutBuffer, int nOutBufferSize, out int lpBytesReturned, IntPtr lpOverlapped);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);
  public const int INVALID_HANDLE_VALUE = -1;
  public static string FindInterface() {
    Guid g = new Guid("DA9F8C2B-7E4F-49A1-9D4E-6F2B0E1A0C4D");
    IntPtr h = SetupDiGetClassDevsW(ref g, null, IntPtr.Zero, 0x10 | 0x02);
    if (h == (IntPtr)(-1)) return "";
    try {
      var d = new SP_DEVICE_INTERFACE_DATA();
      d.cbSize = Marshal.SizeOf(typeof(SP_DEVICE_INTERFACE_DATA));
      if (!SetupDiEnumDeviceInterfaces(h, IntPtr.Zero, ref g, 0, ref d)) return "";
      int req = 0;
      SetupDiGetDeviceInterfaceDetailW(h, ref d, IntPtr.Zero, 0, out req, IntPtr.Zero);
      if (req <= 0) return "";
      IntPtr buf = Marshal.AllocHGlobal(req);
      try {
        Marshal.WriteInt32(buf, 8);
        if (!SetupDiGetDeviceInterfaceDetailW(h, ref d, buf, req, out req, IntPtr.Zero)) return "";
        return Marshal.PtrToStringUni(IntPtr.Add(buf, 4));
      } finally { Marshal.FreeHGlobal(buf); }
    } finally { SetupDiDestroyDeviceInfoList(h); }
  }
}
'@
}
$path = [B0VddNative]::FindInterface()
if (-not $path) { Write-Output 'result=interface_missing'; exit 2 }; Write-Output "iface=$path"
$h = [B0VddNative]::CreateFileW($path, [uint32]3221225472, [uint32]3, [IntPtr]::Zero, [uint32]3, [uint32]1179648, [IntPtr]::Zero)
if ($h -eq [IntPtr](-1)) { Write-Output ("open_failed_err=" + [Runtime.InteropServices.Marshal]::GetLastWin32Error()); exit 3 }
function Ctl([int]$fn, [int]$access) { return [uint32]((0x22 -shl 16) -bor ($fn -shl 2) -bor ($access -shl 14)) }
try {
  if ($Action -eq 'PING') {
    $code = Ctl 0x801 1
    Write-Output ('ping_code=0x{0:X}' -f [uint32]$code)
    $ret = 0
    $ok = [B0VddNative]::DeviceIoControl($h, $code, $null, 0, $null, 0, [ref]$ret, [IntPtr]::Zero)
    if ($ok) { Write-Output 'result=success'; exit 0 }
    Write-Output ("result=failed err=" + [Runtime.InteropServices.Marshal]::GetLastWin32Error()); exit 4
  } else {
    $bytes = [Text.Encoding]::Unicode.GetBytes($Command + [char]0)
    $code = Ctl 0x800 2
    $ret = 0
    $ok = [B0VddNative]::DeviceIoControl($h, $code, $bytes, $bytes.Length, $null, 0, [ref]$ret, [IntPtr]::Zero)
    if ($ok) { Write-Output "result=success command=$Command"; exit 0 }
    Write-Output ("result=failed err=" + [Runtime.InteropServices.Marshal]::GetLastWin32Error()); exit 5
  }
} finally { [B0VddNative]::CloseHandle($h) | Out-Null }