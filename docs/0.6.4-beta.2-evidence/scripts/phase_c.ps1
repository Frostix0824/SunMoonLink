# 0.6.4-E phase c: Host locked release/restore + long-press + double-press; screenshots and log slices.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064Phase {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static void Down(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk,0), 0u, UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk, (byte)MapVirtualKey(vk,0), 2u, UIntPtr.Zero); }
  public static void Combo(byte mainVk, bool ctrl, bool alt, bool shift, int holdMs=0, int repeats=0){
    if(ctrl) Down(0x11); if(alt) Down(0x12); if(shift) Down(0x10); if(ctrl||alt||shift) Thread.Sleep(60);
    Down(mainVk); Thread.Sleep(70);
    for(int i=0;i<repeats;i++){ Thread.Sleep(180); Down(mainVk); } // auto-repeat keydowns without up
    if(holdMs>0) Thread.Sleep(holdMs);
    Up(mainVk); Thread.Sleep(60);
    if(shift) Up(0x10); if(alt) Up(0x12); if(ctrl) Up(0x11);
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
  public static bool IsFg(IntPtr h){ return GetForegroundWindow() == h; }
}
"@
$p = Get-Process electron | Where-Object { $_.MainWindowTitle -like '*SunMoonLink*' } | Select-Object -First 1
$h=$p.MainWindowHandle
[void][E064Phase]::Focus($h); Start-Sleep -Milliseconds 700
"focus isFg=$([E064Phase]::IsFg($h))"
$log='D:\dev\SunMoonLink\core\build\stream-ui.tab1.log'
function Shot($name){
  $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height
  $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose()
  $out="D:\dev\SunMoonLink\docs\0.6.4-E-evidence\screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  "SHOT $name ok"
}
function ReadLog(){
  $fs=[IO.File]::Open($log,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8)
  $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close()
  return @($txt -split "`r?`n")
}
function DumpLog($label,$from){
  "---- $label ----"
  $lines=ReadLog
  $out=@()
  for($i=$from;$i -lt $lines.Length;$i++){
    if($lines[$i] -match '快捷键|强制释放|已恢复鼠标|补松|进入捕获|退出锁定|进入锁定|已发一次绝对|系统键捕获 (生效|放行|转发)|hud |已恢复鼠标|本地光标'){ $out += $lines[$i] }
  }
  $out | Select-Object -Last 16 | ForEach-Object { $_ }
  "lines=$from..$($lines.Length-1)"
}
# Step 1: currently released=1 -> restore capture
$n=(ReadLog).Length; [E064Phase]::Combo(0x0D,$true,$true,$false); Start-Sleep -Milliseconds 900; DumpLog 'S1 restore-from-released' $n; Shot 'c_host_recaptured_from_released'
# Step 2: release
$n=(ReadLog).Length; [E064Phase]::Combo(0x0D,$true,$true,$false); Start-Sleep -Milliseconds 900; DumpLog 'S2 release' $n; Shot 'c_host_released'
# Step 3: restore capture
$n=(ReadLog).Length; [E064Phase]::Combo(0x0D,$true,$true,$false); Start-Sleep -Milliseconds 900; DumpLog 'S3 restore' $n; Shot 'c_host_recaptured'
# Step 4: long press with auto-repeat keydowns -> must release once only
$n=(ReadLog).Length; [E064Phase]::Combo(0x0D,$true,$true,$false,0,5); Start-Sleep -Milliseconds 1000; DumpLog 'S4 longpress repeats=5' $n; Shot 'c_host_after_longpress'
# Step 5: press once to restore, then double press quickly -> release then restore (2 actions)
$n=(ReadLog).Length; [E064Phase]::Combo(0x0D,$true,$true,$false); Start-Sleep -Milliseconds 700
[E064Phase]::Combo(0x0D,$true,$true,$false); Start-Sleep -Milliseconds 180; [E064Phase]::Combo(0x0D,$true,$true,$false); Start-Sleep -Milliseconds 800
DumpLog 'S5 restore-then-doublepress' $n

