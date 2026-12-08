param(
  [int]$HoldMs = 500,
  [int]$DoStart = 1,
  [int]$StartX = 32, [int]$StartY = 1056
)
$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$uiLog = Join-Path $repo 'core\build\stream-ui.log'
$slotJson = Join-Path $repo 'core\build\testdata\slot-rect.json'
$winmove = Join-Path $repo 'core\build\Release\winmove.exe'

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class C8 {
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
[C8]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

function Ensure-Foreground([IntPtr]$h) {
  if ([C8]::GetForegroundWindow() -eq $h) { return $true }
  [C8]::ShowWindow($h, 9) | Out-Null
  [C8]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30
  [C8]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 80
  [C8]::SwitchToThisWindow($h, $true); [C8]::BringWindowToTop($h) | Out-Null
  [C8]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 250
  if ([C8]::GetForegroundWindow() -eq $h) { return $true }
  $fg = [C8]::GetForegroundWindow(); $pid2 = 0
  $ft = [C8]::GetWindowThreadProcessId($fg, [ref]$pid2); $mt = [C8]::GetCurrentThreadId()
  [C8]::AttachThreadInput($ft, $mt, $true) | Out-Null
  [C8]::SetForegroundWindow($h) | Out-Null
  [C8]::AttachThreadInput($ft, $mt, $false) | Out-Null
  Start-Sleep -Milliseconds 300
  return ([C8]::GetForegroundWindow() -eq $h)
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

$pts = @(
  @(231,131), @(960,131), @(1689,131),
  @(231,539), @(960,539), @(1689,539),
  @(231,949), @(960,949), @(1689,949)
)

if (-not (Ensure-Foreground $hwnd)) { throw '拿不到前台焦点' }
$i = 0
foreach ($pt in $pts) {
  if (-not (Ensure-Foreground $hwnd)) { throw '9 点循环中丢焦点' }
  $p = FrameToScreen $pt[0] $pt[1]
  [C8]::SetCursorPos($p[0], $p[1]) | Out-Null
  Start-Sleep -Milliseconds $HoldMs
  $i++
  "P$i 目标帧 $($pt[0]),$($pt[1]) -> 屏幕 $($p[0]),$($p[1])"
}

if ($DoStart -eq 1) {
  Start-Sleep -Milliseconds 300
  $p2 = FrameToScreen $StartX $StartY
  "点开始 -> 屏幕 $($p2[0]),$($p2[1])"
  [C8]::SetCursorPos($p2[0], $p2[1]) | Out-Null
  Start-Sleep -Milliseconds 400
  [C8]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
  [C8]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 1200
}
"--- 客户端输入日志 ---"
(Select-String -Path $uiLog -Pattern '\[输入\]' | Select-Object -Last 3).Line