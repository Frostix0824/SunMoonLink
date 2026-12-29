# 0.6.4-E phase d enter: Smart unknown + borderless fullscreen + click in picture -> relative-locked.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064D {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static void Down(byte vk){ keybd_event(vk,(byte)MapVirtualKey(vk,0),0u,UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk,(byte)MapVirtualKey(vk,0),2u,UIntPtr.Zero); }
  public static void Click(int x,int y){ SetCursorPos(x,y); Thread.Sleep(120); mouse_event(2,0,0,0,UIntPtr.Zero); Thread.Sleep(80); mouse_event(4,0,0,0,UIntPtr.Zero); }
  public static bool Focus(IntPtr h){
    uint fpid; uint ft = GetWindowThreadProcessId(GetForegroundWindow(), out fpid);
    uint my = GetCurrentThreadId();
    AttachThreadInput(ft, my, true); AttachThreadInput(GetWindowThreadProcessId(h, out fpid), my, true);
    keybd_event(0x12,0,0,UIntPtr.Zero); keybd_event(0x12,0,2,UIntPtr.Zero);
    ShowWindow(h, 5); BringWindowToTop(h); bool r = SetForegroundWindow(h);
    AttachThreadInput(ft, my, false); AttachThreadInput(GetWindowThreadProcessId(h, out fpid), my, false);
    return r;
  }
  public static bool IsFg(IntPtr h){ return GetForegroundWindow() == h; }
}
"@
$p = Get-Process electron | Where-Object { $_.MainWindowTitle -like '*SunMoonLink*' } | Select-Object -First 1
$h=$p.MainWindowHandle
$log='D:\dev\SunMoonLink\core\build\stream-ui.tab2.log'
function ReadLog(){ $fs=[IO.File]::Open($log,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="D:\dev\SunMoonLink\docs\0.6.4-E-evidence\screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
[void][E064D]::Focus($h); Start-Sleep -Milliseconds 800
"fg=$([E064D]::IsFg($h))"
$n=(ReadLog).Length
[E064D]::Click(1280,720); Start-Sleep -Milliseconds 1300
$lines=ReadLog; for($i=$n;$i -lt $lines.Length;$i++){ if($lines[$i] -match '智能|进入捕获|进入锁定|系统键捕获 (生效|放行)|hud |画面内本机光标|点击'){ $lines[$i] } }
Shot 'd_smart_relative_entered'

