Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class KeyInject2 {
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit, Size=40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  public static uint Key(ushort vk, bool up) {
    var inp = new INPUT[1];
    inp[0].type = 1;
    inp[0].ki.wVk = vk;
    inp[0].ki.dwFlags = up ? 2u : 0u;
    return SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }
}
"@
$keys = @(0xA2, 0xA4, 0xA0, 0x50)
foreach ($k in $keys) { $r=[KeyInject2]::Key([uint16]$k, $false); Start-Sleep -Milliseconds 30 }
Start-Sleep -Milliseconds 120
foreach ($k in ($keys[3..0])) { $r=[KeyInject2]::Key([uint16]$k, $true); Start-Sleep -Milliseconds 30 }
"sent size=$([System.Runtime.InteropServices.Marshal]::SizeOf([type][KeyInject2+INPUT])) lastRet=$r err=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error())"
