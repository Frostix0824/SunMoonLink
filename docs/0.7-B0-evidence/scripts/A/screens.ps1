param(
  [string]$OutJson = '',
  [string]$ShotPath = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not ('B0DispNative' -as [type])) {
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class B0DispNative {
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
}
'@
}
$screens = @([System.Windows.Forms.Screen]::AllScreens)
$rows = @()
foreach ($s in $screens) {
  $dm = New-Object B0DispNative+DEVMODEA
  $dm.dmSize = [Runtime.InteropServices.Marshal]::SizeOf([type][B0DispNative+DEVMODEA])
  $ok = [B0DispNative]::EnumDisplaySettingsA($s.DeviceName, -1, [ref]$dm)
  $rows += [pscustomobject]@{
    device = $s.DeviceName
    primary = [bool]$s.Primary
    x = [int]$s.Bounds.X
    y = [int]$s.Bounds.Y
    width = [int]$s.Bounds.Width
    height = [int]$s.Bounds.Height
    enumOk = [bool]$ok
    modeWidth = if ($ok) { [int]$dm.dmPelsWidth } else { 0 }
    modeHeight = if ($ok) { [int]$dm.dmPelsHeight } else { 0 }
    hz = if ($ok) { [int]$dm.dmDisplayFrequency } else { 0 }
  }
}
$obj = [pscustomobject]@{
  timestamp = (Get-Date).ToString('o')
  host = $env:COMPUTERNAME
  screen_count = $rows.Count
  screens = $rows
}
$json = $obj | ConvertTo-Json -Depth 5
if ($OutJson) {
  [System.IO.File]::WriteAllText($OutJson, $json, (New-Object System.Text.UTF8Encoding($false)))
}
$json
if ($ShotPath) {
  $left = ($rows | ForEach-Object { $_.x } | Measure-Object -Minimum).Minimum
  $top = ($rows | ForEach-Object { $_.y } | Measure-Object -Minimum).Minimum
  $right = ($rows | ForEach-Object { $_.x + $_.width } | Measure-Object -Maximum).Maximum
  $bottom = ($rows | ForEach-Object { $_.y + $_.height } | Measure-Object -Maximum).Maximum
  $w = [Math]::Max(1, $right - $left)
  $h = [Math]::Max(1, $bottom - $top)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen([int]$left, [int]$top, 0, 0, $bmp.Size)
  $g.Dispose()
  $bmp.Save($ShotPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $bmp.Dispose()
  Write-Output "screenshot_saved=$ShotPath ${w}x${h}"
}