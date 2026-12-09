param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ServiceName = 'SunshineService',
  [switch]$RemoveConfig
)

# 卸载：停服务 -> 删服务 -> 删防火墙 -> 按选择删配置
$ErrorActionPreference = 'Continue'
$backupDir = Join-Path $InstallDir 'backup'
if (Test-Path -LiteralPath $backupDir) {
  Add-Content -LiteralPath (Join-Path $backupDir 'install-log.txt') -Value ("[{0}] uninstall begin RemoveConfig={1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), [bool]$RemoveConfig) -Encoding UTF8
}

$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc) {
  & sc.exe stop $ServiceName | Out-Null
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ((Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status -ne 'Stopped' -and $sw.Elapsed.TotalSeconds -lt 25) { Start-Sleep -Milliseconds 300 }
  & sc.exe delete $ServiceName | Out-Null
  Start-Sleep -Seconds 1
}

foreach ($r in @('SunMoonLink Core (TCP)', 'SunMoonLink Core (UDP)')) {
  & netsh.exe advfirewall firewall delete rule name="$r" | Out-Null
}

if ($RemoveConfig) {
  Remove-Item -LiteralPath (Join-Path $InstallDir 'config') -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $InstallDir 'backup') -Recurse -Force -ErrorAction SilentlyContinue
}

Remove-Item -LiteralPath 'HKCU:\Software\SunMoonLink' -Recurse -Force -ErrorAction SilentlyContinue
exit 0