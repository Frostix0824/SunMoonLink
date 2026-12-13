$ErrorActionPreference = 'Continue'
$e = 'C:\Users\26736\Doubao\chats\2026-12-14\new-chat-2\0.3-22-evidence'
$coreLog = 'D:\dev\SunMoonLink\core\build\stream-ui.tab1.log'
$appLog = 'C:\Users\26736\AppData\Roaming\SunMoonLink\logs\app-20261214.log'

function Set-Fw([string]$state) {
  foreach ($p in 'domain','private','public') {
    & netsh advfirewall set $p'profile' state $state | Out-Null
  }
}

try {
  Get-Process electron,smcore -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  & netsh advfirewall firewall delete rule name="SML-block-video-udp" | Out-Null
  Set-Fw 'on'
  Start-Sleep -Seconds 1
  & netsh advfirewall firewall add rule name="SML-block-video-udp" dir=out action=block protocol=UDP remoteport=47998 program="D:\dev\SunMoonLink\core\build\Release\smcore.exe" enable=yes profile=any | Out-Null
  & netsh advfirewall firewall add rule name="SML-block-video-udp2" dir=out action=block protocol=UDP remoteport=47998 program="D:\dev\SunMoonLink\node_modules\electron\dist\electron.exe" enable=yes profile=any | Out-Null
  'firewall on + block rules added'

  if (Test-Path $coreLog) { Remove-Item $coreLog -Force }
  $p = Start-Process -FilePath 'D:\dev\SunMoonLink\node_modules\electron\dist\electron.exe' -ArgumentList @('D:\dev\SunMoonLink','--remote-debugging-port=9222') -PassThru
  for ($i=0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    $r = & node "$e\cdp.mjs" "!!document.querySelector('button.stream')" 2>$null
    if ($r -eq 'true') { break }
  }
  & node "$e\cdp.mjs" "document.querySelector('button.stream').click(); 'clicked'"
  "click at $((Get-Date).ToString('HH:mm:ss'))"
  Start-Sleep -Seconds 19
  if (Test-Path $coreLog) { Copy-Item $coreLog "$e\C3-core-timeout-no_data.log" -Force }
  '--- core log tail ---'
  if (Test-Path $coreLog) { Get-Content $coreLog | Select-Object -Last 16 }
  '--- app log tail ---'
  if (Test-Path $appLog) { Get-Content $appLog | Select-String '初始化未就绪|退出' | Select-Object -Last 4 | ForEach-Object { $_.Line } }
}
finally {
  & netsh advfirewall firewall delete rule name="SML-block-video-udp" | Out-Null
  & netsh advfirewall firewall delete rule name="SML-block-video-udp2" | Out-Null
  Set-Fw 'off'
  'firewall restored: off, rules removed'
  if (Test-Path $coreLog) { Copy-Item $coreLog "$e\C3-core-timeout-no_data.log" -Force }
}