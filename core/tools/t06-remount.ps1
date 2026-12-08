# T06 任务 6 补测：同一会话内「点挂载 → 断开 → 再挂载」连做 3 次。
# 真实 UI 路径（点按钮），验证每次都能重新出画面、不黑屏、主机不 BUSY。
#
# 用法：
#   pwsh -File core\tools\t06-remount.ps1 -HostIP 10.126.126.2 -Web admin:baseline2026 -Tag remount
param(
  [string]$HostIP = '10.126.126.2',
  [string]$Web = 'admin:baseline2026',
  [string]$Tag = 'remount',
  [int]$CdpPort = 9223
)

$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$out = Join-Path $repo 'core\build\shots'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$winmove = Join-Path $repo 'core\build\Release\winmove.exe'
$dump = Join-Path $repo 'core\build\Release\dumpscreen.exe'
$log = Join-Path $repo 'core\build\stream-ui.log'
Add-Type -AssemblyName System.Drawing

# 0. 清干净：不留上一个进程、不让主机停在 BUSY
Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
& (Join-Path $repo 'core\build\Release\smcore.exe') --host $HostIP --web $Web --cancel | Out-Null
Start-Sleep -Seconds 2
Remove-Item $log -Force -ErrorAction SilentlyContinue

# 1. 起应用（不 automount，全靠脚本点按钮）
$env:SML_STREAM_HOST = $HostIP
$env:SML_STREAM_PIN = '1234'
$env:SML_STREAM_WEB = $Web
$env:SML_STREAM_SECONDS = '0'
Remove-Item Env:\SML_RENDER_AUTOMOUNT -ErrorAction SilentlyContinue
Start-Process -FilePath "$repo\node_modules\electron\dist\electron.exe" -ArgumentList '.', "--remote-debugging-port=$CdpPort" | Out-Null

# 2. 等窗口 + devtools
$deadline = (Get-Date).AddSeconds(60)
$w = $null
while ((Get-Date) -lt $deadline) {
  try { $w = $null
    $q = (& $winmove --find SunMoonLink --query) -join ' '
    $m = [regex]::Match($q, 'clientOrigin=(-?\d+),(-?\d+)')
    if ($m.Success) { $w = @{ cx = [int]$m.Groups[1].Value; cy = [int]$m.Groups[2].Value }; break }
  } catch { }
  Start-Sleep -Milliseconds 500
}
if (-not $w) { throw '找不到主窗口' }
try { Invoke-RestMethod "http://127.0.0.1:$CdpPort/json/version" | Out-Null } catch { throw 'devtools 没起来' }
"窗口客户区原点: $($w.cx),$($w.cy)"

# 3. 跑三轮 挂载/断开
$env:CDP_PORT = "$CdpPort"
$env:SML_SHOT_DIR = $out
$env:SML_TAG = $Tag
$env:SML_ORIGIN = "$($w.cx),$($w.cy)"
$env:SML_DUMP = $dump
$env:SML_LOG = $log
$raw = (& node (Join-Path $repo 'core\tools\t06-remount.mjs')) -join "`n"
$raw
$res = $raw | ConvertFrom-Json

# 4. 判定：每轮都要有帧尺寸、槽位不能是全黑
"--- 判定 ---"
$ok = $true
foreach ($c in $res.cycles) {
  $img = [System.Drawing.Bitmap]::FromFile($c.shot)
  $sum = 0L; $n = 0
  for ($y = 0; $y -lt $img.Height; $y += 7) {
    for ($x = 0; $x -lt $img.Width; $x += 7) {
      $p = $img.GetPixel($x, $y); $sum += ($p.R + $p.G + $p.B); $n++
    }
  }
  $img.Dispose()
  $mean = [math]::Round($sum / (3.0 * $n), 2)
  $hasFrame = $c.stats -match '帧\s*\d+[x×]\d+'
  $black = $mean -lt 4
  if ($black -or -not $hasFrame -or -not $c.ready -or $c.busy) { $ok = $false }
  "第 $($c.cycle) 次: $($c.state) | $($c.stats) | 画面平均亮度 $mean | 帧尺寸 $hasFrame | 黑屏 $black | 画面输出就绪 $($c.ready) | 主机 BUSY $($c.busy) | 耗时 $($c.ms)ms"
  $png = [System.IO.Path]::ChangeExtension($c.shot, '.png')
  $im2 = [System.Drawing.Image]::FromFile($c.shot)
  $im2.Save($png, [System.Drawing.Imaging.ImageFormat]::Png); $im2.Dispose()
  Remove-Item $c.shot -Force
}

# 5. 日志判据：每轮当场都读到"画面输出就绪"、没有 BUSY（日志每次挂载被 'w' 重写，所以按轮取证）
$busy = ($res.cycles | Where-Object { $_.busy }).Count
$ready = ($res.cycles | Where-Object { $_.ready }).Count
"日志: 每轮都画面输出就绪 $ready/3, 出现 BUSY 的轮次 $busy"
if ($ready -lt 3 -or $busy -gt 0) { $ok = $false }

Get-Content $log | Select-String -Pattern '画面输出就绪|协商结果|\[ *[0-9]+s\] 收到' | ForEach-Object { $_.Line.Trim() } | Select-Object -Last 9
Copy-Item $log (Join-Path $out "$Tag-log.txt") -Force

# 6. 收尾
Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
& (Join-Path $repo 'core\build\Release\smcore.exe') --host $HostIP --web $Web --cancel | Out-Null
"总数: " + $(if ($ok) { '通过' } else { '不通过' })
