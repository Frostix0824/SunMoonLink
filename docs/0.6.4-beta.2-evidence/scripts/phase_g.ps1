# 0.6.4-E phase g: Client mode regression: hotkey release/restore, typing, F1-F24, numpad Enter.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064G {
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
  public static void Combo(){ Down(0x11); Thread.Sleep(50); Down(0x12); Thread.Sleep(50); Down(0x0D); Thread.Sleep(70); Up(0x0D); Thread.Sleep(50); Up(0x12); Thread.Sleep(40); Up(0x11); }
  public static void TypeAscii(string s){
    foreach(char ch in s){ short r=VkKeyScanA((byte)ch); byte vk=(byte)(r&0xFF); bool sh=(r&0x100)!=0;
      if(sh){ Down(0x10); Thread.Sleep(25); } Down(vk); Thread.Sleep(50); Up(vk); Thread.Sleep(35); if(sh){ Up(0x10); Thread.Sleep(25); } }
  }
  public static void FKeys(){ for(byte vk=0x70; vk<=0x87; vk++){ Down(vk); Thread.Sleep(55); Up(vk); Thread.Sleep(55); } }
  public static void NumpadEnter(){ keybd_event(0x0D,0x1C,1u,UIntPtr.Zero); Thread.Sleep(70); keybd_event(0x0D,0x1C,3u,UIntPtr.Zero); }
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
$log='D:\dev\SunMoonLink\core\build\stream-ui.tab3.log'
function ReadLog(){ $fs=[IO.File]::Open($log,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Dump($label,$from){ "---- $label ----"; $lines=ReadLog; for($i=$from;$i -lt $lines.Length;$i++){ if($lines[$i] -match '快捷键|已恢复鼠标|强制释放|补松|hud |键盘 \|'){ $lines[$i] } }; "lines=$from..$($lines.Length-1)" }
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="D:\dev\SunMoonLink\docs\0.6.4-E-evidence\screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
[void][E064G]::Focus($h); Start-Sleep -Milliseconds 800
"fg=$([E064G]::IsFg($h))"
$n=(ReadLog).Length; [E064G]::Combo(); Start-Sleep -Milliseconds 800; Dump 'G1 client release' $n; Shot 'g_client_released'
$n=(ReadLog).Length; [E064G]::Combo(); Start-Sleep -Milliseconds 800; Dump 'G2 client restore' $n; Shot 'g_client_restored'
$n=(ReadLog).Length; [E064G]::TypeAscii('a1b2'); Start-Sleep -Milliseconds 700; Dump 'G3 type a1b2' $n
$n=(ReadLog).Length; [E064G]::FKeys(); Start-Sleep -Milliseconds 700; Dump 'G4 F1-F24' $n
$n=(ReadLog).Length; [E064G]::NumpadEnter(); Start-Sleep -Milliseconds 700; Dump 'G5 numpad Enter' $n
