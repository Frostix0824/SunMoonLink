# T07 任务 1 验收：绝对模式「点得到」。
#
#   -Mode grid     16:9 1080p 工况：9 点落点测量 + 开始菜单点击 + 拖动窗口 + 双击标题栏
#   -Mode blackbar 4:3 请求（1440x1080）工况：在黑边里移动/点击必须完全无效，画面里点击要生效
#
# 主机侧光标轨迹由 t07-host-track.ps1 在被控端记录，两边靠「位置序列」对齐（不依赖时钟同步）。
# 用法：pwsh -File core\tools\t07-abs.ps1 -Mode grid -HostIP 10.126.126.22
param(
  [ValidateSet('grid', 'blackbar')] [string]$Mode = 'grid',
  [string]$HostIP = '10.126.126.22',
  [string]$Web = 'admin:baseline2026',
  [string]$Tag = 't07abs',
  [int]$HoldMs = 400
)

$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$smcore = Join-Path $repo 'core\build\Release\smcore.exe'
$shotDir = Join-Path $repo 'core\build\shots'
$dataDir = Join-Path $repo 'core\build\testdata'
$uiLog = Join-Path $repo 'core\build\stream-ui.log'
$slotJson = Join-Path $dataDir 'slot-rect.json'
$cfgPath = Join-Path $env:APPDATA 'SunMoonLink\config.json'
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
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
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
# 物理像素口径：不设 PMv2 的话 PowerShell 的 SetCursorPos 会被 DPI 虚拟化，测出来的数全是假的
[T7]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

function MoveTo([int]$x, [int]$y, [int]$ms = 400) {
  [T7]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds $ms
}

# 后台进程调 SetForegroundWindow 会被系统拒绝（只有前台进程有权限）。TOPMOST 抖一下 +
# AttachThreadInput 借用前台线程的输入队列，是绕过这条限制的标准做法。
function Ensure-Foreground([IntPtr]$h) {
  if ([T7]::GetForegroundWindow() -eq $h) { return $true }
  if ([T7]::IsIconic($h)) { [T7]::ShowWindow($h, 9) | Out-Null }
  # 1) Alt 轻点：临时放开前台锁（任务栏当前是前台时单靠 SetForegroundWindow 必然失败）
  [T7]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [T7]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  # 2) Alt-Tab 同款 API
  [T7]::SwitchToThisWindow($h, $true)
  [T7]::BringWindowToTop($h) | Out-Null
  [T7]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 250
  if ([T7]::GetForegroundWindow() -eq $h) { return $true }
  # 3) 兜底：TOPMOST 抖一下 + 借用当前前台线程输入队列
  [T7]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0003) | Out-Null
  [T7]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0003) | Out-Null
  $fg = [T7]::GetForegroundWindow()
  $fgPid = 0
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
  [T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)   # LEFTDOWN
  Start-Sleep -Milliseconds $gapMs
  [T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)   # LEFTUP
}

function MoveTo([int]$x, [int]$y, [int]$ms = 400) {
  [T7]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds $ms
}

# 从 smcore 日志里抠「画幅映射」的矩形和帧尺寸——输入换算就是按这一份做的，脚本不许另算一套
function Get-Map([string]$file) {
  $txt = Get-Content $file -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
  if (-not $txt) { return $null }
  $m = [regex]::Matches($txt, '画幅映射: 缓冲 (\d+)x(\d+) 视频 (\d+)x(\d+) -> 矩形 (-?\d+),(-?\d+) (\d+)x(\d+)')
  if ($m.Count -eq 0) { return $null }
  $g = $m[$m.Count - 1].Groups
  @{ bufW = [int]$g[1].Value; bufH = [int]$g[2].Value; fw = [int]$g[3].Value; fh = [int]$g[4].Value
     rx = [int]$g[5].Value; ry = [int]$g[6].Value; rw = [int]$g[7].Value; rh = [int]$g[8].Value }
}

Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
# 上一次被强杀会留下主机侧的应用（SUNSHINE_SERVER_BUSY）：先正经释放，否则 /launch 拿不到会话
& $smcore --host $HostIP --cancel 2>&1 | Select-Object -Last 2
Start-Sleep -Seconds 2
Remove-Item $uiLog -Force -ErrorAction SilentlyContinue

# ---- 起应用（grid 模式自动挂载；blackbar 模式自己 spawn，好塞 1440x1080） ----
if (Test-Path $cfgPath) { Copy-Item $cfgPath "$cfgPath.t07bak" -Force }
if ($Mode -eq 'grid') {
  $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
  if (-not $cfg.opts) { $cfg.opts = [pscustomobject]@{} }
  $cfg.opts | Add-Member -NotePropertyName res -NotePropertyValue '1080P' -Force
  $cfg.opts | Add-Member -NotePropertyName fpsSel -NotePropertyValue '60 帧' -Force
  $cfg.opts | Add-Member -NotePropertyName bps -NotePropertyValue '20 Mbps' -Force
  $cfg.opts | Add-Member -NotePropertyName dec -NotePropertyValue '自动' -Force
  $cfg.opts | Add-Member -NotePropertyName chroma -NotePropertyValue '4:2:0' -Force
  $cfg.tg | Add-Member -NotePropertyName hdr -NotePropertyValue $false -Force
  $cfg | ConvertTo-Json -Depth 12 | Set-Content $cfgPath -Encoding utf8
}

$env:SML_STREAM_HOST = $HostIP
$env:SML_STREAM_PIN = '1234'
$env:SML_STREAM_WEB = $Web
$env:SML_STREAM_SECONDS = '0'
$env:SML_RENDER_AUTOMOUNT = if ($Mode -eq 'grid') { '1' } else { '0' }
Start-Process -FilePath "$repo\node_modules\electron\dist\electron.exe" -ArgumentList '.' -WorkingDirectory $repo | Out-Null
Start-Sleep -Seconds 6

$w = Query
if (-not $w) { throw '找不到 SunMoonLink 主窗口' }
$hwnd = [IntPtr]([Convert]::ToInt64($w.hwnd, 16))
"win  = $($w.wx),$($w.wy) $($w.ww)x$($w.wh) client=$($w.cw)x$($w.ch) origin=$($w.cx),$($w.cy) dpi=$($w.dpi)"

$proc = $null
if ($Mode -eq 'blackbar') {
  # 槽位从上一轮 grid 跑出来的同尺寸窗口里读（槽位是客户区相对坐标，窗口位置变了也不影响）
  if (-not (Test-Path $slotJson)) { throw '没有 slot-rect.json，先跑一次 -Mode grid' }
  $s = Get-Content $slotJson -Raw | ConvertFrom-Json
  $rect = "$($s.rect.x),$($s.rect.y),$($s.rect.w),$($s.rect.h)"
  "slot = $rect（复用 grid 轮记录的槽位）"
  $plainLog = Join-Path $shotDir "$Tag-smcore.log"
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $smcore
  $psi.Arguments = "--host $HostIP --pin 1234 --child-of $($w.hwnd) --slot-rect $rect " +
                   "--width 1440 --height 1080 --fps 60 --bitrate 20000 --web $Web --seconds 0 --log `"$plainLog`""
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true     # 保持 stdin 开着：EOF 会被 smcore 当成 quit
  $proc = [System.Diagnostics.Process]::Start($psi)
  "smcore pid=$($proc.Id) 1436x1080 请求（4:3）"
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline) {
    if ((Test-Path $plainLog) -and (Get-Content $plainLog -Raw -EA SilentlyContinue) -match '输入线程已启动') { break }
    Start-Sleep -Milliseconds 500
  }
  $logFile = $plainLog
} else {
  $deadline = (Get-Date).AddSeconds(75)
  while ((Get-Date) -lt $deadline) {
    if ((Test-Path $uiLog) -and (Get-Content $uiLog -Raw -EA SilentlyContinue) -match '输入线程已启动') { break }
    Start-Sleep -Milliseconds 500
  }
  $logFile = $uiLog
}
Start-Sleep -Seconds 3

$map = Get-Map $logFile
if (-not $map) { throw "日志里没有「画幅映射」行：$logFile" }
"map  = 缓冲 $($map.bufW)x$($map.bufH) 视频 $($map.fw)x$($map.fh) 矩形 $($map.rx),$($map.ry) $($map.rw)x$($map.rh)"

# 槽位在屏幕上的位置 = 宿主客户区原点 + 槽位矩形
$slot = Get-Content $slotJson -Raw | ConvertFrom-Json
$sx = $w.cx + [int]$slot.rect.x
$sy = $w.cy + [int]$slot.rect.y
$sw = [int]$slot.rect.w
$sh = [int]$slot.rect.h
"slotScreen = $sx,$sy ${sw}x${sh}"

# ---- 前台：Active() 只认 Electron 窗口在前台，抢不到就直说，不许静默跑完 ---
$okFg = Ensure-Foreground $hwnd
if (-not $okFg) { Start-Sleep -Milliseconds 500; $okFg = Ensure-Foreground $hwnd }
$fg = [T7]::GetForegroundWindow()
"foreground = 0x$($fg.ToString('X')) （主窗口 0x$($hwnd.ToString('X'))，一致=$($fg -eq $hwnd)）"
if (-not $okFg) { throw "拿不到前台焦点，输入会被 Active() 拦掉，本轮数据无效" }

$csv = Join-Path $dataDir "$Tag-drive.csv"
"idx,mode,fracX,fracY,clientX,clientY,screenX,screenY,expFrameX,expFrameY" | Set-Content $csv -Encoding utf8

if ($Mode -eq 'grid') {
  $fracs = @(@(0.12, 0.12), @(0.50, 0.12), @(0.88, 0.12),
             @(0.12, 0.50), @(0.50, 0.50), @(0.88, 0.50),
             @(0.12, 0.88), @(0.50, 0.88), @(0.88, 0.88))
  $i = 0
  foreach ($f in $fracs) {
    if (-not (Ensure-Foreground $hwnd)) { throw "驱动过程中丢了前台焦点（第 $i 点）" }
    $cx = [int]($map.rx + $f[0] * ($map.rw - 1))
    $cy = [int]($map.ry + $f[1] * ($map.rh - 1))
    $efx = [int](($cx - $map.rx + 0.5) * $map.fw / $map.rw)
    $efy = [int](($cy - $map.ry + 0.5) * $map.fh / $map.rh)
    MoveTo ($sx + $cx) ($sy + $cy) $HoldMs
    "$i,grid,$($f[0]),$($f[1]),$cx,$cy,$($sx + $cx),$($sy + $cy),$efx,$efy" | Add-Content $csv -Encoding utf8
    $i++
  }
  "9 点落点驱动完成"

  # 开始菜单：画面左下 (30,1050) 是 Win11 开始按钮
  Shot "$Tag-before" $sx $sy $sw $sh
  $bx = [int](($map.rx + ($map.rw - 1) * 30.0 / $map.fw))
  $by = [int](($map.ry + ($map.rh - 1) * 1050.0 / $map.fh))
  "  开始按钮映射到客户区 $bx,$by"
  Click ($sx + $bx) ($sy + $by)
  Start-Sleep -Milliseconds 1200
  Shot "$Tag-startmenu" $sx $sy $sw $sh
  Click ($sx + $bx) ($sy + $by)
  Start-Sleep -Milliseconds 800

  # 拖动 Notepad（主机上已放在 900,250 560x380，标题栏中心 1180,262）
  $fx1 = [int](($map.rx + ($map.rw - 1) * 1180.0 / $map.fw))
  $fy1 = [int](($map.ry + ($map.rh - 1) * 262.0 / $map.fh))
  $fx2 = [int](($map.rx + ($map.rw - 1) * 1430.0 / $map.fw))
  $fy2 = [int](($map.ry + ($map.rh - 1) * 562.0 / $map.fh))
  Shot "$Tag-predrag" $sx $sy $sw $sh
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
  Start-Sleep -Milliseconds 700
  Shot "$Tag-postdrag" $sx $sy $sw $sh
  "拖动完成（1180,262 -> 1430,562）"

  # 双击标题栏（拖完的窗口标题栏中心 1430,562）-> 最大化
  [T7]::SetCursorPos($sx + $fx2, $sy + $fy2) | Out-Null
  Start-Sleep -Milliseconds 250
  [T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
  [T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 90
  [T7]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
  [T7]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 900
  Shot "$Tag-dblclick" $sx $sy $sw $sh
  "双击标题栏完成（期望最大化）"
} else {
  # 4:3：黑边在左右两侧，矩形 rx 就是黑边宽度
  $barX = [int]([Math]::Max(2, $map.rx / 2))
  $midY = [int]($map.ry + $map.rh / 2)
  "黑边宽度 rx=$($map.rx)，测试点在客户区 x=$barX（画面内起点 x=$($map.rx)）"
  Shot "$Tag-43-before" $sx $sy $sw $sh
  # 1) 黑边里移动 + 点击 x3
  for ($k = 0; $k -lt 3; $k++) {
    MoveTo ($sx + $barX) ($sy + $midY - 60 + $k * 60) 300
    Click ($sx + $barX) ($sy + $midY - 60 + $k * 60)
    Start-Sleep -Milliseconds 400
  }
  "  黑边内 3 次移动+点击完成（判据：主机光标全程不许动、桌面不许有任何反应）"
  Shot "$Tag-43-bar" $sx $sy $sw $sh
  # 2) 画面内点击（中点）作为对照
  $inX = [int]($map.rx + $map.rw / 2)
  $inY = [int]($map.ry + $map.rh / 2)
  MoveTo ($sx + $inX) ($sy + $inY) 500
  Click ($sx + $inX) ($sy + $inY)
  Start-Sleep -Milliseconds 500
  "  画面内点击完成（判据：主机光标跳到 720,540）"
  Shot "$Tag-43-in" $sx $sy $sw $sh
}

# ---- 取证日志 ----
"--- 输入相关日志 ---"
Get-Content $logFile | Select-String -Pattern '输入|画幅映射|协商结果|画面输出就绪|rectcheck' |
  ForEach-Object { $_.Line.Trim() } | Select-Object -Last 24

# ---- 收尾 ----
if ($proc) {
  try { $proc.StandardInput.WriteLine('quit'); $proc.StandardInput.Flush() } catch {}
  Start-Sleep -Seconds 4
  if (-not $proc.HasExited) { $proc.Kill() }
} 
[T7]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
Start-Sleep -Seconds 8
Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path "$cfgPath.t07bak") { Move-Item "$cfgPath.t07bak" $cfgPath -Force }
"收尾完成"
