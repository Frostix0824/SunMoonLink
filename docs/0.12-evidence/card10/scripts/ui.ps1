param([string]$Op = 'shot', [int]$X = 0, [int]$Y = 0, [string]$Out = '', [string]$Text = '', [int]$Keys = 0)
# 卡6：FROSTIX 桌面极简点击/截图助手（只在取证时用；坐标是 2560x1440 实际像素）
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Ui6 {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Click(int x, int y, int doubleClick) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(120);
    mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero);
    if (doubleClick == 1) { System.Threading.Thread.Sleep(90); mouse_event(2,0,0,0,UIntPtr.Zero); mouse_event(4,0,0,0,UIntPtr.Zero); }
  }
  public static void Move(int x, int y) { SetCursorPos(x, y); }
  public static void Wheel(int delta) { mouse_event(0x0800, 0, 0, unchecked((uint)delta), UIntPtr.Zero); }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static string Activate(IntPtr h) { ShowWindow(h, 9); System.Threading.Thread.Sleep(300); bool ok = SetForegroundWindow(h); return "activate ok=" + ok; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[Ui6]::SetProcessDPIAware() | Out-Null
function Shot([string]$path) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save($path); $g.Dispose(); $bmp.Dispose()
}
switch ($Op) {
  'shot' { Shot $Out; "shot $Out" }
  'click' { [Ui6]::Click($X, $Y, 0); Start-Sleep -Milliseconds 600; if ($Out) { Shot $Out }; "click $X,$Y" }
  'dblclick' { [Ui6]::Click($X, $Y, 1); Start-Sleep -Milliseconds 900; if ($Out) { Shot $Out }; "dblclick $X,$Y" }
  'wheel' { [Ui6]::Move($X, $Y); Start-Sleep -Milliseconds 150; for($i=0;$i -lt [Math]::Abs($Keys);$i++){ $delta = if($Keys -ge 0){ -120 } else { 120 }; [Ui6]::Wheel($delta); Start-Sleep -Milliseconds 120 }; Start-Sleep -Milliseconds 500; if ($Out) { Shot $Out }; "wheel $Keys at $X,$Y" }
  'activate' { $p = Get-Process $Text -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if($p){ [Ui6]::Activate($p.MainWindowHandle); Start-Sleep -Milliseconds 800; if ($Out) { Shot $Out }; "activated $($p.Id)" } else { "no window for $Text" } }
  'fg' { $p = Get-Process $Text -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if($p){ [Ui6]::keybd_event(0x12,0,0,[UIntPtr]::Zero); [Ui6]::keybd_event(0x12,0,2,[UIntPtr]::Zero); [Ui6]::ShowWindow($p.MainWindowHandle,6)|Out-Null; Start-Sleep -Milliseconds 200; [Ui6]::ShowWindow($p.MainWindowHandle,9)|Out-Null; Start-Sleep -Milliseconds 300; $ok=[Ui6]::SetForegroundWindow($p.MainWindowHandle); Start-Sleep -Milliseconds 500; if ($Out) { Shot $Out }; "fg $($p.Id) ok=$ok" } else { "no window for $Text" } }
}
