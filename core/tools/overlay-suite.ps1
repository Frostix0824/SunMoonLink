param(
  [string]$Tag = 'suite',
  [string]$Scale = '1.0'
)
$ErrorPrompt = 'Stop'
$ErrorActionPreference = 'Stop'
Set-Location 'D:\dev\SunMoonLink'
$repo = 'D:\dev\SunMoonLink'
$out  = Join-Path $repo 'core\build\shots'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$exe  = Join-Path $repo 'core\build\Release\winmove.exe'
$dump = Join-Path $repo 'core\build\Release\dumpscreen.exe'
$log  = Join-Path $repo 'core\build\stream-ui.log'

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
'@

function Shot([string]$name, [int]$x, [int]$y, [int]$w, [int]$h) {
  $bmp = Join-Path $out "$name.bmp"; $png = Join-Path $out "$name.png"
  & $dump --out $bmp --rect "$x,$y,$w,$h" | Out-Null
  $img = [System.Drawing.Image]::FromFile($bmp); $img.Save($png, [System.Drawing.Imaging.ImageFormat]::Png); $img.Dispose()
  Remove-Item $bmp -Force
  "shot -> $png"
}

function Query {
  $q = (& $exe --find SunMoonLink --query) -join ' '
  $m = [regex]::Match($q, 'hwnd=(0x[0-9A-Fa-f]+) window=(-?\d+),(-?\d+) (\d+)x(\d+) client=(\d+)x(\d+) clientOrigin=(-?\d+),(-?\d+) dpi=(\d+)')
  if (-not $m.Success) { return $null }
  @{ hwnd = $m.Groups[1].Value; wx = [int]$m.Groups[2].Value; wy = [int]$m.Groups[3].Value
     ww = [int]$m.Groups[4].Value; wh = [int]$m.Groups[5].Value
     cw = [int]$m.Groups[6].Value; ch = [int]$m.Groups[7].Value
     cx = [int]$m.Groups[8].Value; cy = [int]$m.Groups[9].Value; dpi = [int]$m.Groups[10].Value }
}

function Slot { (Get-Content (Join-Path $repo 'core\build\testdata\slot-rect.json') -Raw | ConvertFrom-Json) }

# ---- 干净启动 ----
Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
$env:SML_STREAM_HOST = '10.126.126.22'
$env:SML_STREAM_PIN  = '1234'
$env:SML_STREAM_WEB  = 'frostix:SunMoonLink2026'
$env:SML_STREAM_SECONDS = '0'
$env:SML_RENDER_AUTOMOUNT = '1'
Start-Process -FilePath "$repo\node_modules\electron\dist\electron.exe" -ArgumentList '.', "--force-device-scale-factor=$Scale" | Out-Null

$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
  if (Test-Path $log) { if ((Get-Content $log -Raw -EA SilentlyContinue) -match '画面输出就绪') { break } }
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Seconds 8

$w = Query; $s = Slot
"win  = $($w.wx),$($w.wy) $($w.ww)x$($w.wh) client=$($w.cw)x$($w.ch) origin=$($w.cx),$($w.cy) dpi=$($w.dpi)"
"slot = $($s.rect.x),$($s.rect.y) $($s.rect.w)x$($s.rect.h)  dpr=$($s.dpr) inner=$($s.inner.w)x$($s.inner.h)"

# 1) 静态定位
Shot "$Tag-slot" ($w.cx + $s.rect.x) ($w.cy + $s.rect.y) $s.rect.w $s.rect.h
Copy-Item $log (Join-Path $out "$Tag-log-1-slot.txt") -Force

# 2) 拖动窗口 160,96，再抓
& $exe --hwnd $w.hwnd --rect "$($w.wx+160),$($w.wy+96),$($w.ww),$($w.wh)" | Out-Null
Start-Sleep -Seconds 3
$w2 = Query
Shot "$Tag-drag" ($w2.cx + $s.rect.x) ($w2.cy + $s.rect.y) $s.rect.w $s.rect.h
Shot "$Tag-drag-window" $w2.wx $w2.wy $w2.ww $w2.wh
Copy-Item $log (Join-Path $out "$Tag-log-2-drag.txt") -Force

# 3) 最小化 4 秒再恢复
$h = [IntPtr]([Convert]::ToInt64($w.hwnd, 16))
[W]::ShowWindow($h, 6) | Out-Null
Start-Sleep -Seconds 4
Copy-Item $log (Join-Path $out "$Tag-log-3-min.txt") -Force
[W]::ShowWindow($h, 9) | Out-Null
[W]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Seconds 6
$w3 = Query
if ($w3) { Shot "$Tag-restore" ($w3.cx + $s.rect.x) ($w3.cy + $s.rect.y) $s.rect.w $s.rect.h }
Copy-Item $log (Join-Path $out "$Tag-log-4-restore.txt") -Force

# 4) 优雅收尾：WM_CLOSE -> smcore 走 /cancel
[W]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
Start-Sleep -Seconds 10
Copy-Item $log (Join-Path $out "$Tag-log-5-close.txt") -Force
"--- 关键行 ---"
Get-Content $log | Select-String -Pattern 'placed|rectcheck|host dpi|minimized|restored|画面输出就绪|探测|[0-9]s\] 收到|主机状态|已停止' |
  ForEach-Object { $_.Line.Trim() } | Select-Object -Last 40
