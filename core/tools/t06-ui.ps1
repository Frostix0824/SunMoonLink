# T06 任务 6 验收：界面改分辨率 -> 重连 -> 客户端 SPS / 统计行给出新帧尺寸，
# 画面仍然在卡片里，几何 ours == expect（原生 overlay 的 rectcheck）。
#
# 用法：
#   pwsh -File core\tools\t06-ui.ps1 -Res 720P -HostIP 10.126.126.2 -Web admin:baseline2026 -Tag ui720
param(
  [string]$Res = '720P',                 # 跟随被控端 / 跟随控制端 / 720P / 1080P / 2K / 4K
  [string]$FpsSel = '60 帧',
  [string]$Bps = '20 Mbps',
  [string]$Dec = '自动',
  [string]$Chroma = '4:2:0',
  [switch]$Hdr,
  [string]$HostIP = '10.126.126.2',
  [string]$Web = 'admin:baseline2026',
  [string]$Tag = 'ui'
)

$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$log = Join-Path $repo 'core\build\stream-ui.log'
$cfgPath = Join-Path $env:APPDATA 'SunMoonLink\config.json'
$out = Join-Path $repo 'core\build\shots'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$winmove = Join-Path $repo 'core\build\Release\winmove.exe'
$dump = Join-Path $repo 'core\build\Release\dumpscreen.exe'

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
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
  $q = (& $winmove --find SunMoonLink --query) -join ' '
  $m = [regex]::Match($q, 'hwnd=(0x[0-9A-Fa-f]+) window=(-?\d+),(-?\d+) (\d+)x(\d+) client=(\d+)x(\d+) clientOrigin=(-?\d+),(-?\d+) dpi=(\d+)')
  if (-not $m.Success) { return $null }
  @{ hwnd = $m.Groups[1].Value; wx = [int]$m.Groups[2].Value; wy = [int]$m.Groups[3].Value
     ww = [int]$m.Groups[4].Value; wh = [int]$m.Groups[5].Value
     cw = [int]$m.Groups[6].Value; ch = [int]$m.Groups[7].Value
     cx = [int]$m.Groups[8].Value; cy = [int]$m.Groups[9].Value; dpi = [int]$m.Groups[10].Value }
}

# ---- 1. 干净启动 ----
Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
Remove-Item $log -Force -ErrorAction SilentlyContinue

# 被控端桌面若开着全屏 kiosk 页，会盖住整个屏幕（而且串流抓到的是它的独占画面，杀掉后变黑）：
# 必须在开流之前就关掉，截完再拉起
$kiosk = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -EA SilentlyContinue |
  Where-Object { $_.CommandLine -match '--kiosk' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
$kioskCmd = if ($kiosk) { $kiosk.CommandLine } else { $null }
if ($kiosk) { Stop-Process -Id $kiosk.ProcessId -Force; Start-Sleep -Seconds 3; 'kiosk 已临时关闭（截图后自动拉起）' }

# ---- 2. 把界面选项写进配置（等价于用户在设置里改这几项） ----
if (Test-Path $cfgPath) { Copy-Item $cfgPath "$cfgPath.t06bak" -Force }
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
if (-not $cfg.opts) { $cfg.opts = [pscustomobject]@{} }
$cfg.opts | Add-Member -NotePropertyName res     -NotePropertyValue $Res     -Force
$cfg.opts | Add-Member -NotePropertyName fpsSel  -NotePropertyValue $FpsSel  -Force
$cfg.opts | Add-Member -NotePropertyName bps     -NotePropertyValue $Bps     -Force
$cfg.opts | Add-Member -NotePropertyName dec     -NotePropertyValue $Dec     -Force
$cfg.opts | Add-Member -NotePropertyName chroma  -NotePropertyValue $Chroma  -Force
$cfg.tg  | Add-Member -NotePropertyName hdr     -NotePropertyValue ([bool]$Hdr) -Force
$cfg | ConvertTo-Json -Depth 12 | Set-Content $cfgPath -Encoding utf8
"config: res=$Res fpsSel=$FpsSel bps=$Bps dec=$Dec chroma=$Chroma hdr=$($Hdr.IsPresent)"

# ---- 3. 起应用（automount 会替我们点一次“挂载测试画面”） ----
$env:SML_STREAM_HOST = $HostIP
$env:SML_STREAM_PIN  = '1234'
$env:SML_STREAM_WEB  = $Web
$env:SML_STREAM_SECONDS = '0'
$env:SML_RENDER_AUTOMOUNT = '1'
Start-Process -FilePath "$repo\node_modules\electron\dist\electron.exe" -ArgumentList '.' | Out-Null

$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
  if (Test-Path $log) { if ((Get-Content $log -Raw -EA SilentlyContinue) -match '画面输出就绪') { break } }
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Seconds 8

# ---- 4. 取证 ----
$w = Query
$s = Get-Content (Join-Path $repo 'core\build\testdata\slot-rect.json') -Raw | ConvertFrom-Json
if (-not $w) { throw '找不到主窗口' }
"win  = $($w.wx),$($w.wy) $($w.ww)x$($w.wh) client=$($w.cw)x$($w.ch) origin=$($w.cx),$($w.cy) dpi=$($w.dpi)"
"slot = $($s.rect.x),$($s.rect.y) $($s.rect.w)x$($s.rect.h)  dpr=$($s.dpr) inner=$($s.inner.w)x$($s.inner.h)"
# 截屏前把窗口抬到最前（否则可能截到别的窗口）
$ph = [IntPtr]([Convert]::ToInt64($w.hwnd, 16))
[W]::ShowWindow($ph, 9) | Out-Null
[W]::SetForegroundWindow($ph) | Out-Null
Start-Sleep -Milliseconds 800
Shot "$Tag-slot" ($w.cx + $s.rect.x) ($w.cy + $s.rect.y) $s.rect.w $s.rect.h
Shot "$Tag-window" $w.wx $w.wy $w.ww $w.wh
Copy-Item $log (Join-Path $out "$Tag-log.txt") -Force

"--- 关键行 ---"
Get-Content $log | Select-String -Pattern 'args=|协商结果|画面输出就绪|rectcheck|\[ *[0-9]+s\] 收到|hw frame pool|自动降级|失败' |
  ForEach-Object { $_.Line.Trim() } | Select-Object -Last 30

# ---- 5. 收尾：WM_CLOSE 走正常收尾（LiStopConnection + /cancel） ----
$h = [IntPtr]([Convert]::ToInt64($w.hwnd, 16))
[W]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
Start-Sleep -Seconds 10
Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
# 配置还原（把测试用的选项撤掉，别把用户的设置改坏）
if (Test-Path "$cfgPath.t06bak") { Move-Item "$cfgPath.t06bak" $cfgPath -Force }
# 拉起刚才临时关掉的 kiosk 页
if ($kioskCmd) {
  $exe = [regex]::Match($kioskCmd, '^"([^"]+)"').Groups[1].Value
  $argStr = $kioskCmd.Substring($kioskCmd.IndexOf($exe) + $exe.Length).Trim()
  Start-Process -FilePath $exe -ArgumentList $argStr -EA SilentlyContinue
  'kiosk 已恢复'
}