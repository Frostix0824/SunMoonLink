param([string]$Op = 'enum', [string]$Dev = '\\.\DISPLAY1', [int]$W = 0, [int]$H = 0, [int]$Hz = 0)
# 卡6：FROSTIX 显示模式枚举/切换助手（EnumDisplaySettings + ChangeDisplaySettingsEx）
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic; using System.Text;
public static class Disp6 {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields; public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Ansi)] public static extern bool EnumDisplaySettingsA(string dev, int modeNum, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Ansi)] public static extern int ChangeDisplaySettingsExA(string dev, ref DEVMODE dm, IntPtr hwnd, uint flags, IntPtr lp);
  public static string Enum(string dev) {
    var sb = new StringBuilder();
    var cur = new DEVMODE(); cur.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    EnumDisplaySettingsA(dev, -1, ref cur);
    sb.AppendLine(string.Format("CURRENT {0}: {1}x{2}@{3} bpp={4} fields=0x{5:X}", dev, cur.dmPelsWidth, cur.dmPelsHeight, cur.dmDisplayFrequency, cur.dmBitsPerPel, cur.dmFields));
    var set = new SortedDictionary<string, SortedSet<int>>();
    var dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    int i = 0;
    while (EnumDisplaySettingsA(dev, i, ref dm)) {
      string k = dm.dmPelsWidth + "x" + dm.dmPelsHeight;
      if (!set.ContainsKey(k)) set[k] = new SortedSet<int>();
      set[k].Add(dm.dmDisplayFrequency);
      i++;
    }
    sb.AppendLine("TOTAL " + i);
    foreach (var kv in set) sb.AppendLine(kv.Key + " : " + string.Join(",", kv.Value));
    return sb.ToString();
  }
  public static string Set(string dev, int w, int h, int hz) {
    var dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    dm.dmPelsWidth = w; dm.dmPelsHeight = h; dm.dmDisplayFrequency = hz; dm.dmBitsPerPel = 32;
    dm.dmFields = 0x80000 | 0x100000 | 0x400000; // DM_BITSPERPEL | DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY
    dm.dmFields |= 0x400000;
    int r = ChangeDisplaySettingsExA(dev, ref dm, IntPtr.Zero, 0x1 | 0x4, IntPtr.Zero); // CDS_UPDATEREGISTRY | CDS_GLOBAL
    return "ChangeDisplaySettingsEx -> " + r;
  }
}
'@
switch ($Op) {
  'enum' { [Disp6]::Enum($Dev) }
  'set' { [Disp6]::Set($Dev, $W, $H, $Hz) }
}
