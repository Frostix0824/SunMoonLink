# 0.6.4-E phase e: Host locked stop hotkey Ctrl+Alt+Shift+Q -> closes tab, no disconnect prompt, no auto reconnect.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public class E064S {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public static void Down(byte vk){ keybd_event(vk,(byte)MapVirtualKey(vk,0),0u,UIntPtr.Zero); }
  public static void Up(byte vk){ keybd_event(vk,(byte)MapVirtualKey(vk,0),2u,UIntPtr.Zero); }
  public static void StopCombo(){ Down(0x11); Thread.Sleep(60); Down(0x12); Thread.Sleep(60); Down(0x10); Thread.Sleep(60); Down(0x51); Thread.Sleep(100); Up(0x51); Thread.Sleep(60); Up(0x10); Thread.Sleep(40); Up(0x12); Thread.Sleep(40); Up(0x11); }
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
function Shot($name){ $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$b.Size); $g.Dispose(); $out="D:\dev\SunMoonLink\docs\0.6.4-E-evidence\screens\$name.png"; $bmp.Save($out,[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose(); "SHOT $name ok" }
function ReadLog(){ if(-not (Test-Path $log)){ return @() }; $fs=[IO.File]::Open($log,'Open','Read','ReadWrite'); $sr=New-Object IO.StreamReader($fs,[Text.Encoding]::UTF8); $txt=$sr.ReadToEnd(); $sr.Close(); $fs.Close(); return @($txt -split "`r?`n") }
[void][E064S]::Focus($h); Start-Sleep -Milliseconds 800
"fg_before_stop=$([E064S]::IsFg($h))"
Shot 'e2_smart_stop_before_tab'
"tabs_before=$(node docs\0.6.4-evidence\scripts\cdp.js eval "(function(){try{return JSON.stringify({tabs:S.tabs,active:S.active,remote:S.remote,view:S.view,toast:(document.querySelector('.toast')||{}).textContent||''});}catch(e){return 'ERR '+e;}})()")"
$before=(ReadLog).Length
[E064S]::StopCombo()
Start-Sleep -Milliseconds 1200
Shot 'e2_smart_stop_after_tab'
Start-Sleep -Seconds 4
Shot 'e2_smart_stop_after_4s'
"tabs_after=$(node docs\0.6.4-evidence\scripts\cdp.js eval "(function(){try{return JSON.stringify({tabs:S.tabs,active:S.active,remote:S.remote,view:S.view,toast:(document.querySelector('.toast')||{}).textContent||'',modal:(document.querySelector('.modal')||{}).textContent||''});}catch(e){return 'ERR '+e;}})()")"
"---- core log from $before ----"
$lines=ReadLog; for($i=$before;$i -lt $lines.Length;$i++){ if($lines[$i] -match 'EVT user-stop|停流|断开|退出|关闭|reconnect|自动重连|hud '){ $lines[$i] } }; "total=$($lines.Length)"
"---- processes ----"; Get-Process electron,smcore -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,MainWindowTitle | Format-Table -AutoSize | Out-String

