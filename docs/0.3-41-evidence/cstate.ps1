# C 机状态取证脚本（在 C 机交互会话里跑）：屏幕、显示适配器、我方记录一次全打印
param([string]$Tag = 'now')
$exe = 'C:\Program Files\SunMoonLink\tools\vdd-assistant\VddAssistant.exe'
"=== state @ $Tag $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
"--- 显示适配器（Get-PnpDevice -Class Display） ---"
Get-PnpDevice -Class Display | Sort-Object InstanceId | ForEach-Object {
  "{0} | {1} | Problem={2} | {3}" -f $_.InstanceId, $_.Status, $_.Problem, $_.FriendlyName
}
"--- 我方记录 HKLM\SOFTWARE\SunMoonLink\Vdd ---"
$k = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\SunMoonLink\Vdd' -ErrorAction SilentlyContinue
if ($k) { $k.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { "  $($_.Name)=$($_.Value)" } } else { '  (记录不存在)' }
"--- 屏幕（交互会话 EnumDisplayDevices） ---"
if (Test-Path $exe) { & $exe --in-session dump } else { '  (助手 exe 不存在)' }
"--- 助手服务 ---"
Get-Service SMLVddAssistant -ErrorAction SilentlyContinue | ForEach-Object { "  $($_.Name) $($_.Status) $($_.StartType)" }
