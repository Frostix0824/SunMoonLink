# 0.6.4-E phase g Alt+Tab to local notepad + type z9x8c7; host must receive 0 bytes.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064T {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern short VkKeyScanA(byte ch);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static void Down(byte vk){ keybd_event(vk,(byte)MapVirtualKey(vk,0),0u,UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk,(byte)MapVirtualKey(vk,0),2u,UIntPtr.Zero); }
  public static void AltTab(){ Down(0x12); Thread.Sleep(80); Down(0x09); Thread.Sleep(80); Up(0x09); Thread.Sleep(80); Up(0x12); }
  public static void TypeAscii(string s){
    foreach(char ch in s){ short r=VkKeyScanA((byte)ch); byte vk=(byte)(r&0xFF); bool sh=(r&0x100)!=0;
      if(sh){ Down(0x10); Thread.Sleep(30); } Down(vk); Thread.Sleep(55); Up(vk); Thread.Sleep(40); if(sh){ Up(0x10); Thread.Sleep(25); } }
  }
  public static bool Focus(IntPtr h){
    uint fpid; uint ft = GetWindowThreadProcessId(GetForegroundWindow(), out fpid);
    uint my = GetCurrentThreadId();
    AttachThreadInput(ft, my, true); AttachThreadInput(GetWindowThreadProcessId(h, out fpid), my, true);
    keybd_event(0x12,0,0,UIntPtr.Zero); keybd_event(0x12,0,2,UIntPtr.Zero);
    ShowWindow(h, 5); BringWindowToTop(h); bool r = SetForegroundWindow(h);
    AttachThreadInput(ft, my, false); AttachThreadInput(GetWindowThreadProcessId(h, out fpid), my, false);
    return r;
  }
  public static string FgName(){ IntPtr h=GetForegroundWindow(); uint pid; GetWindowThreadProcessId(h,out pid); try{ return pid + ":" + System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return pid+":?"; } }
}
"@
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="D:\dev\SunMoonLink\docs\0.6.4-E-evidence\screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
$np = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if(-not $np){ Start-Process notepad; Start-Sleep -Seconds 2; $np = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
if(-not $np){ throw 'notepad not found' }
"notepad_pid=$($np.Id) title=$($np.MainWindowTitle)"
$ep = Get-Process electron | Where-Object { $_.MainWindowTitle -like '*SunMoonLink*' } | Select-Object -First 1
[void][E064T]::Focus($np.MainWindowHandle); Start-Sleep -Milliseconds 900
"fg_notepad_first=$([E064T]::FgName())"
[void][E064T]::Focus($ep.MainWindowHandle); Start-Sleep -Milliseconds 900
"fg_before_alt_tab=$([E064T]::FgName())"
[E064T]::AltTab(); Start-Sleep -Milliseconds 1000
"fg_after_alt_tab=$([E064T]::FgName())"
if(([E064T]::FgName()) -notmatch '^24732:notepad$'){ throw "Alt+Tab did not land on notepad: $([E064T]::FgName())" }
[E064T]::TypeAscii('z9x8c7'); Start-Sleep -Milliseconds 500
"fg_after_typing=$([E064T]::FgName())"
Shot 'g_notepad_typed_z9x8c7_v2'

