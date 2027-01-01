param([int]$Vk = 27, [int]$Times = 1)
# 发送一个按键（keybd_event）：27=Esc，40=Down，13=Enter
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class K10 {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Tap(byte vk){ keybd_event(vk,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(40); keybd_event(vk,0,2,UIntPtr.Zero); }
}
'@
for($i=0;$i -lt $Times;$i++){ [K10]::Tap([byte]$Vk); Start-Sleep -Milliseconds 120 }
"sent vk=$Vk x$Times"
