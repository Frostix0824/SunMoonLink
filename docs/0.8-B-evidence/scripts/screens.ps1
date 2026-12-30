param([string]$OutJson = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
if (-not ('B0MaxFpsNative' -as [type])) {
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class B0MaxFpsNative {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DEVMODEA {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion;
    public short dmDriverVersion;
    public short dmSize;
    public short dmDriverExtra;
    public int dmFields;
    public int dmPositionX;
    public int dmPositionY;
    public int dmDisplayOrientation;
    public int dmDisplayFixedOutput;
    public short dmColor;
    public short dmDuplex;
    public short dmYResolution;
    public short dmTTOption;
    public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels;
    public int dmBitsPerPel;
    public int dmPelsWidth;
    public int dmPelsHeight;
    public int dmDisplayFlags;
    public int dmDisplayFrequency;
    public int dmICMMethod;
    public int dmICMIntent;
    public int dmMediaType;
    public int dmDitherType;
    public int dmReserved1;
    public int dmReserved2;
    public int dmPanningWidth;
    public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Ansi)]
  public static extern bool EnumDisplaySettingsA(string deviceName, int modeNum, ref DEVMODEA devMode);
  public static string ModesJson(string deviceName, int width, int height) {
    var hzSet = new SortedSet<int>();
    var all = new SortedSet<string>();
    for (int i = 0; ; i++) {
      DEVMODEA dm = new DEVMODEA();
      dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODEA));
      if (!EnumDisplaySettingsA(deviceName, i, ref dm)) break;
      if (dm.dmPelsWidth == width && dm.dmPelsHeight == height) hzSet.Add(dm.dmDisplayFrequency);
      all.Add(dm.dmPelsWidth + "x" + dm.dmPelsHeight + "@" + dm.dmDisplayFrequency);
    }
    var hz = new List<string>();
    foreach (int h in hzSet) hz.Add(h.ToString());
    return "{\"refresh_list\":[" + string.Join(",", hz) + "],\"mode_count\":" + all.Count + "}";
  }
}
'@
}
$rows = @()
foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
  $dm = New-Object B0MaxFpsNative+DEVMODEA
  $dm.dmSize = [Runtime.InteropServices.Marshal]::SizeOf([type][B0MaxFpsNative+DEVMODEA])
  $ok = [B0MaxFpsNative]::EnumDisplaySettingsA($s.DeviceName, -1, [ref]$dm)
  $modesRaw = [B0MaxFpsNative]::ModesJson($s.DeviceName, [int]$dm.dmPelsWidth, [int]$dm.dmPelsHeight)
  $modes = $modesRaw | ConvertFrom-Json
  $maxHz = 0
  foreach ($h in $modes.refresh_list) { if ([int]$h -gt $maxHz) { $maxHz = [int]$h } }
  $rows += [pscustomobject]@{
    device = $s.DeviceName
    primary = [bool]$s.Primary
    current_width = if ($ok) { [int]$dm.dmPelsWidth } else { 0 }
    current_height = if ($ok) { [int]$dm.dmPelsHeight } else { 0 }
    current_hz = if ($ok) { [int]$dm.dmDisplayFrequency } else { 0 }
    refresh_list_at_current = @($modes.refresh_list)
    max_fps_at_current = $maxHz
    mode_count = [int]$modes.mode_count
  }
}
$obj = [pscustomobject]@{ timestamp = (Get-Date).ToString('o'); host = $env:COMPUTERNAME; screens = $rows }
$json = $obj | ConvertTo-Json -Depth 6
if ($OutJson) { [System.IO.File]::WriteAllText($OutJson, $json, (New-Object System.Text.UTF8Encoding($false))) }
$json
