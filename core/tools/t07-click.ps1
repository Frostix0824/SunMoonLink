param(
  [int]$DblX = 1388, [int]$DblY = 562,
  [int]$StartX = 32, [int]$StartY = 1050,
  [int]$NoStart = 0,
  [int]$GapMs = 40, [int]$PairMs = 90
)
$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$uiLog = Join-Path $repo 'core\build\stream-ui.log'
$slotJson = Join-Path $repo 'core\build\testdata\slot-rect.json'
$winmove = Join-Path $repo 'core\build\Release\winmove.exe'

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class C7 {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool at);
}
'@
[C7]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

function Ensure-Foreground([IntPtr]$h) {
  if ([C7]::GetForegroundWindow() -eq $h) { return $true }
  [C7]::ShowWindow($h, 9) | Out-Null
  [C7]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30
  [C7]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 80
  [C7]::SwitchToThisWindow($h, $true); [C7]::BringWindowToTop($h) | Out-Null
  [C7]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 250
  if ([C7]::GetForegroundWindow() -eq $h) { return $true }
  $fg = [C7]::GetForegroundWindow(); $pid2 = 0
  $ft = [C7]::GetWindowThreadProcessId($fg, [ref]$pid2); $mt = [C7]::GetCurrentThreadId()
  [C7]::AttachThreadInput($ft, $mt, $true) | Out-Null
  [C7]::SetForegroundWindow($h) | Out-Null
  [C7]::AttachThreadInput($ft, $mt, $false) | Out-Null
  Start-Sleep -Milliseconds 300
  return ([C7]::GetForegroundWindow() -eq $h)
}

function Query {
  $q = (& $winmove --find SunMoonLink --query) -join ' '
  $m = [regex]::Match($q, 'hwnd=(0x[0-9A-Fa-f]+) window=(-?\d+),(-?\d+) (\d+)x(\d+) client=(\d+)x(\d+) clientOrigin=(-?\d+),(-?\d+) dpi=(\d+)')
  if (-not $m.Success) { return $null }
  @{ hwnd = $m.Groups[1].Value; cx = [int]$m.Groups[8].Value; cy = [int]$m.Groups[9].Value }
}
$w = Query
if (-not $w) { throw '找不到 SunMoonLink 主窗口' }
$hwnd = [IntPtr]([Convert]::ToInt64($w.hwnd, 16))
$slot = Get-Content $slotJson -Raw | ConvertFrom-Json
$sx = $w.cx + [int]$slot.rect.x
$sy = $w.cy + [int]$slot.rect.y
$map = (Select-String -Path $uiLog -Pattern '画幅映射' | Select-Object -Last 1).Line
$fwm = [regex]::Match($map, '视频 (\d+)x(\d+) -> 矩形 (-?\d+),(-?\d+) (\d+)x(\d+)')
$fw = [int]$fwm.Groups[1].Value; $fh = [int]$fwm.Groups[2].Value
$rx = [int]$fwm.Groups[3].Value; $ry = [int]$fwm.Groups[4].Value
$rw = [int]$fwm.Groups[5].Value; $rh = [int]$fwm.Groups[6].Value
"slotScreen=$sx,$sy  帧 ${fw}x${fh} 矩形 $rx,$ry ${rw}x${rh}"

function FrameToScreen([int]$fx, [int]$fy) {
  $cx = [int]($rx + ($rw - 1) * $fx / $fw)
  $cy = [int]($ry + ($rh - 1) * $fy / $fh)
  $X = [int]($sx + $cx)
  $Y = [int]($sy + $cy)
  return @($X, $Y)
}

if (-not (Ensure-Foreground $hwnd)) { throw '拿不到前台焦点' }
$p = FrameToScreen $DblX $DblY
"双击标题栏 -> 客户区 $($p[0]-$sx),$($p[1]-$sy) 屏幕 $($p[0]),$($p[1])"
[C7]::SetCursorPos($p[0], $p[1]) | Out-Null
Start-Sleep -Milliseconds 400
[C7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds $GapMs
[C7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds $PairMs
[C7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds $GapMs
[C7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 1500

if ($NoStart -eq 0) {
  if (-not (Ensure-Foreground $hwnd)) { throw '点开始前丢焦点' }
  $p2 = FrameToScreen $StartX $StartY
  "点开始按钮 -> 客户区 $($p2[0]-$sx),$($p2[1]-$sy) 屏幕 $($p2[0]),$($p2[1])"
  [C7]::SetCursorPos($p2[0], $p2[1]) | Out-Null
  Start-Sleep -Milliseconds 300
  [C7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
  [C7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 1500
}
"--- 客户端输入日志 ---"
(Select-String -Path $uiLog -Pattern '\[输入\]' | Select-Object -Last 2).Line


