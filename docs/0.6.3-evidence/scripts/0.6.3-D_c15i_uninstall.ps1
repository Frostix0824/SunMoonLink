# 0.6.3-D FROSTIX 补验 C1.5 i 第 1 步：默认卸载 0.6.3（静默 /S，不勾删除配置），并记录卸载前后对照。
$ErrorActionPreference = 'Continue'
$repo = 'D:\dev\SunMoonLink'
$logs = Join-Path $repo 'docs\0.6.3-evidence\logs'
$outFile = Join-Path $logs '0.6.3-D_c15i_uninstall.txt'

function Snap([string]$tag) {
  $lines = @()
  $lines += "=== SNAP $tag @ $(Get-Date -Format o) ==="
  $lines += "reg_vdd:"
  $lines += ((& "$env:SystemRoot\System32\reg.exe" query "HKLM\SOFTWARE\SunMoonLink\Vdd" /s /reg:64 2>&1 | Out-String).Trim())
  $lines += "reg_vdd_query_exit=$LASTEXITCODE"
  $lines += "pnputil_0002:"
  $lines += (((& "$env:SystemRoot\System32\pnputil.exe" /enum-devices /instanceid "ROOT\DISPLAY\0002" 2>&1 | Out-String) -split "`r?`n" | Where-Object { $_ -match 'Instance|Status|Driver|实例|状态|驱动' }) -join "`n")
  $lines += "root_display_devices:"
  $lines += (((Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like 'ROOT\DISPLAY\*' } | Select-Object InstanceId,Status,FriendlyName,Problem | Format-Table -AutoSize | Out-String -Width 200)).Trim())
  $drv = (& "$env:SystemRoot\System32\pnputil.exe" /enum-drivers 2>&1 | Out-String)
  $lines += "oem83_in_driver_store=$($drv -match 'oem83\.inf') mttvdd_in_driver_store=$($drv -match 'mttvdd\.inf')"
  $lines += "oem83_inf_file_exists=$(Test-Path "$env:SystemRoot\INF\oem83.inf")"
  $lines += "mttvdd_driverstore_dirs=$((Get-ChildItem "$env:SystemRoot\System32\DriverStore\FileRepository" -Directory -Filter 'mttvdd.inf_*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) -join ',')"
  $tp = Get-ChildItem Cert:\LocalMachine\TrustedPublisher -ErrorAction SilentlyContinue
  $lines += "certs_trustedpub_count=$($tp.Count) 7A2146=$(@($tp | Where-Object { $_.Thumbprint -eq '7A2146EDB29E2EAD64AFBE7CEAD0B6085D437A32' }).Count) 4EFC31=$(@($tp | Where-Object { $_.Thumbprint -eq '4EFC31460C619ECAE59C1BCE2C008036D94C84B8' }).Count)"
  $lines += "C_VirtualDisplayDriver_exists=$(Test-Path 'C:\VirtualDisplayDriver')"
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
  $sc = [System.Windows.Forms.Screen]::AllScreens
  $lines += "screens_count=$($sc.Count)"
  foreach ($s in $sc) { $lines += "screen=$($s.DeviceName) bounds=($($s.Bounds.X),$($s.Bounds.Y)) $($s.Bounds.Width)x$($s.Bounds.Height) primary=$($s.Primary)" }
  $lines += "install_exe_exists=$(Test-Path 'C:\Program Files\SunMoonLink\SunMoonLink.exe')"
  $lines += "program_files_sunmoonlink_tree=$((Get-ChildItem 'C:\Program Files\SunMoonLink' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) -join ',')"
  $lines += "svc_assistant=$((Get-Service SMLVddAssistant -ErrorAction SilentlyContinue).Status) svc_host=$((Get-Service SunshineService -ErrorAction SilentlyContinue).Status)"
  $lines += "config_sunshine_conf_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\sunshine.conf') state_json_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\sunshine_state.json') apps_json_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\apps.json') creds_ca_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\credentials\cacert.pem') creds_key_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\credentials\cakey.pem')"
  $lines += "client_cert_exists=$(Test-Path "$env:LOCALAPPDATA\SunMoonLink\client.crt") client_key_exists=$(Test-Path "$env:LOCALAPPDATA\SunMoonLink\client.key") client_uid_exists=$(Test-Path "$env:LOCALAPPDATA\SunMoonLink\client.uid")"
  return $lines
}

$res = @()
$res += "=== 0.6.3-D C1.5 i FROSTIX uninstall start $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') user=$(whoami) admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) ==="
$res += "uninstall_mode=default (silent /S, do NOT check delete config)"
Get-Process SunMoonLink -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch { } }
Start-Sleep -Seconds 2
$res += Snap 'BEFORE'
$un = 'C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe'
$res += "uninstaller_exists=$(Test-Path -LiteralPath $un)"
$sw = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process -FilePath $un -ArgumentList '/S' -PassThru
$deadline = (Get-Date).AddSeconds(240)
Start-Sleep -Seconds 3
while ((Get-Date) -lt $deadline) {
  $stillDir = Test-Path 'C:\Program Files\SunMoonLink\SunMoonLink.exe'
  $proc = Get-Process -Name 'Uninstall SunMoonLink' -ErrorAction SilentlyContinue
  if (-not $stillDir -and -not $proc) { break }
  Start-Sleep -Milliseconds 1000
}
$sw.Stop()
$res += "### uninstall finished $(Get-Date -Format o) took_s=$([math]::Round($sw.Elapsed.TotalSeconds,1)) launcher_exited=$($p.HasExited) launcher_exit=$($p.ExitCode) dir_still=$((Test-Path 'C:\Program Files\SunMoonLink\SunMoonLink.exe'))"
Start-Sleep -Seconds 3
$res += Snap 'AFTER'
$res += "### teardown log (latest uninstall-*.log)"
$log = Get-ChildItem 'C:\ProgramData\SunMoonLink\logs\uninstall-*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($log) {
  $dst = Join-Path $logs '0.6.3-D_c15i_uninstall-raw.log'
  Copy-Item $log.FullName $dst -Force
  $res += "log_file=$($log.FullName) mtime=$($log.LastWriteTime.ToString('s')) copied_to=$dst"
  $res += (Get-Content $log.FullName -Encoding UTF8 | Select-String -Pattern 'vdd|uninstall begin|SUMMARY|ASSERT|keep|config|record removed|settings dir' | ForEach-Object { $_.Line } | Select-Object -First 100)
} else { $res += "no uninstall log found" }
$res += "=== done $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
$res -join "`n" | Out-File $outFile -Encoding utf8
Get-Content $outFile -Encoding utf8