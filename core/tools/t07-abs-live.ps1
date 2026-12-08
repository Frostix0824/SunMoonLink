param(
  [string]$HostIP = '10.126.126.22',
  [string]$Tag = 't07abs',
  [int]$HoldMs = 600,
  [int]$DragX1 = 1180, [int]$DragY1 = 262, [int]$DragX2 = 1430, [int]$DragY2 = 562,
  [int]$DblX = 968, [int]$DblY = 341
)
# 复用已经在跑的客户端会话（不重启、不动 config），只做驱动 + 取证。
$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$shotDir = Join-Path $repo 'core\build\shots'
$dataDir = Join-Path $repo 'core\build\testdata'
$uiLog = Join-Path $repo 'core\build\stream-ui.log'
$slotJson = Join-Path $dataDir 'slot-rect.json'
$winmove = Join-Path $repo 'core\build\Release\winmove.exe'
$dump = Join-Path $repo 'core\build\Release\dumpscreen.exe'
New-Item -ItemType Directory -Force -Path $shotDir, $dataDir | Out-Null

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class T7 {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  public struct POINT { public int X, Y; }
}
'@
[T7]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

function Ensure-Foreground([IntPtr]$h) {
  if ([T7]::GetForegroundWindow() -eq $h) { return $true }
  if ([T7]::IsIconic($h)) { [T7]::ShowWindow($h, 9) | Out-Null }
  [T7]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [T7]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  [T7]::SwitchToThisWindow($h, $true)
  [T7]::BringWindowToTop($h) | Out-Null
  [T7]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 250
  if ([T7]::GetForegroundWindow() -eq $h) { return $true }
  $fg = [T7]::GetForegroundWindow(); $fgPid = 0
  $fgTid = [T7]::GetWindowThreadProcessId($fg, [ref]$fgPid)
  $myTid = [T7]::GetCurrentThreadId()
  [T7]::AttachThreadInput($fgTid, $myTid, $true) | Out-Null
  [T7]::SetForegroundWindow($h) | Out-Null
  [T7]::SetFocus($h) | Out-Null
  [T7]::AttachThreadInput($fgTid, $myTid, $false) | Out-Null
  Start-Sleep -Milliseconds 300
  return ([T7]::GetForegroundWindow() -eq $h)
}

function Shot([string]$name, [int]$x, [int]$y, [int]$w, [int]$h) {
  $bmp = Join-Path $shotDir "$name.bmp"; $png = Join-Path $shotDir "$name.png"
  & $dump --out $bmp --rect "$x,$y,$w,$h" | Out-Null
  $img = [System.Drawing.Image]::FromFile($bmp); $img.Save($png, [System.Drawing.Imaging.ImageFormat]::Png); $img.Dispose()
  Remove-Item $bmp -Force
  "  截图 $name.png"
}

function Query {
  $q = (& $winmove --find SunMoonLink --query) -join ' '
  $m = [regex]::Match($q, 'hwnd=(0x[0-9A-Fa-f]+) window=(-?\d+),(-?\d+) (\d+)x(\d+) client=(\d+)x(\d+) clientOrigin=(-?\d+),(-?\d+) dpi=(\d+)')
  if (-not $m.Success) { return $null }
  @{ hwnd = $m.Groups[1].Value; wx = [int]$m.Groups[2].Value; wy = [int]$m.Groups[3].Value
     ww = [int]$m.Groups[4].Value; wh = [int]$m.Groups[5].Value
     cw = [int]$m.Groups[6].Value; ch = [int]$m.Groups[7].Value
     cx = [int]$m.Groups[8].Value; cy = [int]$m.Groups[9].Value; dpi = [int]$m.Groups[10].Value }
}

function Click([int]$x, [int]$y, [int]$gapMs = 60) {
  [T7]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 90
  [T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds $gapMs
  [T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
}

function MoveTo([int]$x, [int]$y, [int]$ms = 400) {
  [T7]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds $ms
}

function Get-Map([string]$file) {
  $txt = Get-Content $file -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
  if (-not $txt) { return $null }
  $m = [regex]::Matches($txt, '画幅映射: 缓冲 (\d+)x(\d+) 视频 (\d+)x(\d+) -> 矩形 (-?\d+),(-?\d+) (\d+)x(\d+)')
  if ($m.Count -eq 0) { return $null }
  $g = $m[$m.Count - 1].Groups
  @{ bufW = [int]$g[1].Value; bufH = [int]$g[2].Value; fw = [int]$g[3].Value; fh = [int]$g[4].Value
     rx = [int]$g[5].Value; ry = [int]$g[6].Value; rw = [int]$g[7].Value; rh = [int]$g[8].Value }
}

$w = Query
if (-not $w) { throw '找不到 SunMoonLink 主窗口（会话没起来？）' }
$hwnd = [IntPtr]([Convert]::ToInt64($w.hwnd, 16))
"win  = $($w.wx),$($w.wy) $($w.ww)x$($w.wh) client=$($w.cw)x$($w.ch) origin=$($w.cx),$($w.cy) dpi=$($w.dpi)"

$map = Get-Map $uiLog
if (-not $map) { throw "日志里没有「画幅映射」行：$uiLog" }
"map  = 缓冲 $($map.bufW)x$($map.bufH) 视频 $($map.fw)x$($map.fh) 矩形 $($map.rx),$($map.ry) $($map.rw)x$($map.rh)"

$slot = Get-Content $slotJson -Raw | ConvertFrom-Json
$sx = $w.cx + [int]$slot.rect.x
$sy = $w.cy + [int]$slot.rect.y
$sw = [int]$slot.rect.w
$sh = [int]$slot.rect.h
"slotScreen = $sx,$sy ${sw}x${sh}"

$okFg = Ensure-Foreground $hwnd
if (-not $okFg) { Start-Sleep -Milliseconds 600; $okFg = Ensure-Foreground $hwnd }
$fg = [T7]::GetForegroundWindow()
"foreground = 0x$($fg.ToString('X')) （主窗口 0x$($hwnd.ToString('X'))，一致=$($fg -eq $hwnd)）"
if (-not $okFg) { throw '拿不到前台焦点，输入会被 Active() 拦掉，本轮数据无效' }

function Last-Input {
  (Select-String -Path $uiLog -Pattern '\[输入\] 绝对模式' | Select-Object -Last 1).Line
}
"before: $(Last-Input)"

$csv = Join-Path $dataDir "$Tag-drive.csv"
"idx,mode,fracX,fracY,clientX,clientY,screenX,screenY,expFrameX,expFrameY" | Set-Content $csv -Encoding utf8

$fracs = @(@(0.12,0.12), @(0.50,0.12), @(0.88,0.12),
           @(0.12,0.50), @(0.50,0.50), @(0.88,0.50),
           @(0.12,0.88), @(0.50,0.88), @(0.88,0.88))
$i = 0
foreach ($f in $fracs) {
  if (-not (Ensure-Foreground $hwnd)) { throw "驱动过程中丢了前台焦点（第 $i 点）" }
  $cx = [int]($map.rx + $f[0] * ($map.rw - 1))
  $cy = [int]($map.ry + $f[1] * ($map.rh - 1))
  $efx = [int](($cx - $map.rx + 0.5) * $map.fw / $map.rw)
  $efy = [int](($cy - $map.ry + 0.5) * $map.fh / $map.rh)
  MoveTo ($sx + $cx) ($sy + $cy) $HoldMs
  "$i,grid,$($f[0]),$($f[1]),$cx,$cy,$($sx+$cx),$($sy+$cy),$efx,$efy" | Add-Content $csv -Encoding utf8
  $i++
}
"9 点落点驱动完成"

Shot "$Tag-before" $sx $sy $sw $sh

# ---- 1) 拖动窗体标题栏 ----
$fx1 = [int]($map.rx + ($map.rw - 1) * $DragX1 / $map.fw)
$fy1 = [int]($map.ry + ($map.rh - 1) * $DragY1 / $map.fh)
$fx2 = [int]($map.rx + ($map.rw - 1) * $DragX2 / $map.fw)
$fy2 = [int]($map.ry + ($map.rh - 1) * $DragY2 / $map.fh)
if (-not (Ensure-Foreground $hwnd)) { throw '拖拽前丢焦点' }
[T7]::SetCursorPos($sx + $fx1, $sy + $fy1) | Out-Null
Start-Sleep -Milliseconds 250
[T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
for ($k = 1; $k -le 12; $k++) {
  $mx = [int]($fx1 + ($fx2 - $fx1) * $k / 12); $my = [int]($fy1 + ($fy2 - $fy1) * $k / 12)
  [T7]::SetCursorPos($sx + $mx, $sy + $my) | Out-Null
  Start-Sleep -Milliseconds 25
}
Start-Sleep -Milliseconds 150
[T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 800
Shot "$Tag-postdrag" $sx $sy $sw $sh
"拖动完成（$DragX1,$DragY1 -> $DragX2,$DragY2）"

# ---- 2) 双击窗体客户区里的按钮（主机侧按钮会记日志并打开文件）----
$dx = [int]($map.rx + ($map.rw - 1) * $DblX / $map.fw)
$dy = [int]($map.ry + ($map.rh - 1) * $DblY / $map.fh)
if (-not (Ensure-Foreground $hwnd)) { throw '双击前丢焦点' }
[T7]::SetCursorPos($sx + $dx, $sy + $dy) | Out-Null
Start-Sleep -Milliseconds 300
[T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
[T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 90
[T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
[T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 1200
Shot "$Tag-dblclick" $sx $sy $sw $sh
"双击完成（主机 $DblX,$DblY 的按钮）"

# ---- 3) 点开始菜单：点一下就不管了，留给主机侧去核实是否真的打开 ----
$bx = [int]($map.rx + ($map.rw - 1) * 30.0 / $map.fw)
$by = [int]($map.ry + ($map.rh - 1) * 1050.0 / $map.fh)
"  开始按钮 -> 客户区 $bx,$by（主机 30,1050）"
if (-not (Ensure-Foreground $hwnd)) { throw '点开始前丢焦点' }
Click ($sx + $bx) ($sy + $by)
Start-Sleep -Milliseconds 1500
Shot "$Tag-startmenu" $sx $sy $sw $sh
"开始菜单点击已发出（不收回去，等主机侧核实）"

Start-Sleep -Seconds 5
"after : $(Last-Input)"
"--- 最近输入日志 ---"
Get-Content $uiLog | Select-String -Pattern '\[输入\]|画幅映射|画面输出就绪|协商结果' | Select-Object -Last 8 |
  ForEach-Object { $_.Line.Trim() }