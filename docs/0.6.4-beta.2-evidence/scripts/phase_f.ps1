# 0.6.4-E phase f: Host capture system-key swallow + plain Enter unchanged.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064F {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static void Down(byte vk,bool ext=false){ byte sc=(byte)MapVirtualKey(vk,0); keybd_event(vk,sc,ext?1u:0u,UIntPtr.Zero); }
  public static void Up(byte vk,bool ext=false){ byte sc=(byte)MapVirtualKey(vk,0); keybd_event(vk,sc,(ext?1u:0u)|2u,UIntPtr.Zero); }
  public static void Tap(byte vk,bool ext=false){ Down(vk,ext); Thread.Sleep(70); Up(vk,ext); Thread.Sleep(70); }
  public static void AltTab(){ Down(0x12); Thread.Sleep(80); Down(0x09); Thread.Sleep(80); Up(0x09); Thread.Sleep(80); Up(0x12); }
  public static void AltF4(){ Down(0x12); Thread.Sleep(80); Down(0x73); Thread.Sleep(80); Up(0x73); Thread.Sleep(80); Up(0x12); }
  public static void WinTap(){ Down(0x5B); Thread.Sleep(90); Up(0x5B); }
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
$log='D:\dev\SunMoonLink\core\build\stream-ui.tab1.log'
function ReadLog(){ $fs=[IO.File]::Open($log,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
function Dump($label,$from){ "---- $label ----"; $lines=ReadLog; for($i=$from;$i -lt $lines.Length;$i++){ if($lines[$i] -match '系统键捕获转发|快捷键|进入捕获|退出锁定|hud |画面内本机光标'){ $lines[$i] } }; "lines=$from..$($lines.Length-1)" }
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="D:\dev\SunMoonLink\docs\0.6.4-E-evidence\screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
[void][E064F]::Focus($h); Start-Sleep -Milliseconds 800
"fg_initial=$([E064F]::IsFg($h))"
$n=(ReadLog).Length; [E064F]::AltTab(); Start-Sleep -Milliseconds 600; Dump 'F1 alt_tab' $n; "fg_after_alt_tab=$([E064F]::IsFg($h))"
$n=(ReadLog).Length; [E064F]::WinTap(); Start-Sleep -Milliseconds 600; Dump 'F2 win' $n; "fg_after_win=$([E064F]::IsFg($h))"
$n=(ReadLog).Length; [E064F]::AltF4(); Start-Sleep -Milliseconds 600; Dump 'F3 alt_f4' $n; "fg_after_alt_f4=$([E064F]::IsFg($h))"
Shot 'f_host_after_system_keys'
$n=(ReadLog).Length; [E064F]::Tap(0x0D); Start-Sleep -Milliseconds 700; Dump 'F4 plain Enter' $n; Shot 'f_host_after_plain_enter'
