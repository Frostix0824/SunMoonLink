# 0.6.3-D FROSTIX 补验 C1.5 i 第 3 步：用 dist\SunMoonLink-Setup-0.6.3-beta.1.exe 静默装回，
# 确认记录恢复为完整字段（无 Source）、双服务 Running。
$ErrorActionPreference = 'Continue'
$repo = 'D:\dev\SunMoonLink'
$logs = Join-Path $repo 'docs\0.6.3-evidence\logs'
$outFile = Join-Path $logs '0.6.3-D_c15i_reinstall.txt'
$setup = Join-Path $repo 'dist\SunMoonLink-Setup-0.6.3-beta.1.exe'

function Snap([string]$tag) {
  $lines = @()
  $lines += "=== SNAP $tag @ $(Get-Date -Format o) ==="
  $lines += "reg_vdd:"
  $lines += ((& "$env:SystemRoot\System32\reg.exe" query "HKLM\SOFTWARE\SunMoonLink\Vdd" /s /reg:64 2>&1 | Out-String).Trim())
  if (Test-Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd') {
    $k = Get-ItemProperty 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
    $names = @($k.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object { $_.Name })
    $lines += "record_property_count=$($names.Count)"
    $lines += "record_property_names=$($names -join ',')"
    $lines += "has_Source=$($names -contains 'Source') has_Schema=$($names -contains 'Schema') has_Stage=$($names -contains 'Stage') has_InfName=$($names -contains 'InfName') has_DriverVersion=$($names -contains 'DriverVersion') has_PublishedName=$($names -contains 'PublishedName') has_MonitorInstanceIds=$($names -contains 'MonitorInstanceIds') has_DeviceInstanceId=$($names -contains 'DeviceInstanceId') has_SettingsCreated=$($names -contains 'SettingsCreated') has_SettingsDir=$($names -contains 'SettingsDir') has_InstalledAt=$($names -contains 'InstalledAt') has_AddedCertThumbs=$($names -contains 'AddedCertThumbs')"
    $lines += "field_values=$(($names | ForEach-Object { "$_=$($k.PSObject.Properties[$_].Value)" }) -join ' | ')"
  }
  $lines += "pnputil_0002:"
  $lines += (((& "$env:SystemRoot\System32\pnputil.exe" /enum-devices /instanceid "ROOT\DISPLAY\0002" 2>&1 | Out-String) -split "`r?`n" | Where-Object { $_ -match 'Instance|Status|Driver|实例|状态|驱动' }) -join "`n")
  $lines += "root_display_devices:"
  $lines += (((Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like 'ROOT\DISPLAY\*' } | Select-Object InstanceId,Status,FriendlyName,Problem | Format-Table -AutoSize | Out-String -Width 200)).Trim())
  $drv = (& "$env:SystemRoot\System32\pnputil.exe" /enum-drivers 2>&1 | Out-String)
  $m = [regex]::Match($drv, '(?s)Published Name:\s+(oem\d+\.inf).{0,200}?Original Name:\s+mttvdd\.inf')
  $lines += "oem83_in_driver_store=$($drv -match 'oem83\.inf') mttvdd_in_driver_store=$($drv -match 'mttvdd\.inf')"
  $lines += "oem83_inf_file_exists=$(Test-Path "$env:SystemRoot\INF\oem83.inf")"
  $tp = Get-ChildItem Cert:\LocalMachine\TrustedPublisher -ErrorAction SilentlyContinue
  $lines += "certs_trustedpub_count=$($tp.Count) 7A2146=$(@($tp | Where-Object { $_.Thumbprint -eq '7A2146EDB29E2EAD64AFBE7CEAD0B6085D437A32' }).Count) 4EFC31=$(@($tp | Where-Object { $_.Thumbprint -eq '4EFC31460C619ECAE59C1BCE2C008036D94C84B8' }).Count)"
  $lines += "C_VirtualDisplayDriver_exists=$(Test-Path 'C:\VirtualDisplayDriver')"
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
  $sc = [System.Windows.Forms.Screen]::AllScreens
  $lines += "screens_count=$($sc.Count)"
  foreach ($s in $sc) { $lines += "screen=$($s.DeviceName) bounds=($($s.Bounds.X),$($s.Bounds.Y)) $($s.Bounds.Width)x$($s.Bounds.Height) primary=$($s.Primary)" }
  $lines += "svc_assistant=$((Get-Service SMLVddAssistant -ErrorAction SilentlyContinue).Status) svc_host=$((Get-Service SunshineService -ErrorAction SilentlyContinue).Status)"
  foreach ($f in 'C:\Program Files\SunMoonLink\SunMoonLink.exe','C:\Program Files\SunMoonLink\tools\vdd-assistant\VddAssistant.exe','C:\Program Files\SunMoonLink\resources\app.asar','C:\Program Files\SunMoonLink\resources\host-teardown.ps1') {
    if (Test-Path -LiteralPath $f) { $lines += "$f bytes=$((Get-Item -LiteralPath $f).Length) sha256=$((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash)" } else { $lines += "MISSING $f" }
  }
  $lines += "config_sunshine_conf_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\sunshine.conf') state_json_exists=$(Test-Path 'C:\Program Files\SunMoonLink\config\sunshine_state.json')"
  $lines += "client_cert_exists=$(Test-Path "$env:LOCALAPPDATA\SunMoonLink\client.crt") client_key_exists=$(Test-Path "$env:LOCALAPPDATA\SunMoonLink\client.key")"
  return $lines
}

$res = @()
$res += "=== 0.6.3-D C1.5 i FROSTIX reinstall start $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') user=$(whoami) admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) ==="
$res += "setup=$setup exists=$(Test-Path -LiteralPath $setup) bytes=$((Get-Item -LiteralPath $setup).Length) sha256=$((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash)"
$res += Snap 'BEFORE_INSTALL'
$sw = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru
$exited = $p.WaitForExit(240000)
$sw.Stop()
if ($exited) { $res += "installer_exit=$($p.ExitCode) elapsed_s=$([math]::Round($sw.Elapsed.TotalSeconds,1))" } else { $res += "installer_TIMEOUT elapsed_s=$([math]::Round($sw.Elapsed.TotalSeconds,1))" }
Start-Sleep -Seconds 3
Get-Process SunMoonLink -ErrorAction SilentlyContinue | ForEach-Object { $res += "killing leftover client pid=$($_.Id)"; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 8
$res += Snap 'AFTER_INSTALL'
$res += "### install-log.txt (copied + last 60 lines)"
$il = 'C:\Program Files\SunMoonLink\backup\install-log.txt'
if (Test-Path -LiteralPath $il) {
  $dst = Join-Path $logs '0.6.3-D_c15i_reinstall-install-log.txt'
  Copy-Item -LiteralPath $il -Destination $dst -Force
  $res += "install_log_copy=$dst bytes=$((Get-Item $dst).Length) mtime=$((Get-Item $il).LastWriteTime.ToString('s'))"
  $res += ((Get-Content -LiteralPath $il -Encoding utf8 | Select-Object -Last 60) -join "`n")
} else { $res += "no install-log.txt" }
$res += "=== done $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
$res -join "`n" | Out-File $outFile -Encoding utf8
Get-Content $outFile -Encoding utf8