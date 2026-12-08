param(
  [string]$HostIP = '10.126.126.22',
  [string]$Web = 'https://10.126.126.22:47990',
  [int]$WaitSec = 150
)
# 只负责：清场 -> 释放主机应用 -> 把 config 调到 1080P/60/20Mbps -> 起 electron -> 等到输入线程和画幅映射都出来
$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$uiLog = Join-Path $repo 'core\build\stream-ui.log'
$cfgPath = Join-Path $env:APPDATA 'SunMoonLink\config.json'
$smcore = Join-Path $repo 'core\build\Release\smcore.exe'

Get-Process electron, smcore -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
& $smcore --host $HostIP --cancel 2>&1 | Select-Object -Last 2
Start-Sleep -Seconds 2
Remove-Item $uiLog -Force -ErrorAction SilentlyContinue

if (Test-Path $cfgPath) {
  if (-not (Test-Path "$cfgPath.t07bak")) { Copy-Item $cfgPath "$cfgPath.t07bak" -Force }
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
$env:SML_RENDER_AUTOMOUNT = '1'
Start-Process -FilePath "$repo\node_modules\electron\dist\electron.exe" -ArgumentList '.' -WorkingDirectory $repo | Out-Null
"electron 已启动 $(Get-Date -Format HH:mm:ss)，等输入线程 + 画幅映射（最多 ${WaitSec}s）"

$deadline = (Get-Date).AddSeconds($WaitSec)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 800
  if (-not (Test-Path $uiLog)) { continue }
  $txt = Get-Content $uiLog -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
  if ($txt -and $txt -match '输入线程已启动' -and $txt -match '画幅映射') {
    "就绪 $(Get-Date -Format HH:mm:ss)"
    Get-Content $uiLog | Select-String -Pattern '协商结果|画面输出就绪|输入线程已启动|画幅映射' |
      ForEach-Object { $_.Line.Trim() }
    exit 0
  }
}
"超时：还没就绪，看日志 $uiLog"
Get-Content $uiLog -Tail 12
exit 1