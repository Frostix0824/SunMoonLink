$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$log = 'C:\sml_b0\TC572-retry\R2-install.txt'
$lines = [System.Collections.Generic.List[string]]::new()
function Log([string]$m) { $line = "[$(Get-Date -Format o)] $m"; $lines.Add($line); Write-Output $line }
function Step([string]$desc, [scriptblock]$sb) { Log "### $desc"; try { $o = & $sb 2>&1 | Out-String; if ($o.Trim()) { foreach ($l in ($o -split "`r?`n")) { $lines.Add($l); Write-Output $l } } } catch { Log "EXC: $($_.Exception.Message)"; $lines.Add("EXC: $($_.Exception.Message)") } }
$install = 'C:\Program Files\SunMoonLink'
$misc = Join-Path $install 'resources\misc'
$scriptsDir = Join-Path $misc 'vdd'
$cfg = Join-Path $install 'config'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Log "R2 install start host=$env:COMPUTERNAME user=$(([Security.Principal.WindowsIdentity]::GetCurrent()).Name) admin=$isAdmin build=$((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber)"

Step 'stage Win10 ZakoVDD 0.15.15.10 payload into resources\misc\vdd\driver\win10 and refresh helper' {
  $win10Dir = Join-Path $scriptsDir 'driver\win10'
  New-Item -ItemType Directory -Force -Path $win10Dir, (Join-Path $scriptsDir 'driver\latest') | Out-Null
  Copy-Item 'C:\sml_b0\vdd-win10\*' $win10Dir -Force
  Copy-Item 'C:\sml_b0\zako_root\scripts\vdd-device-helper.ps1' (Join-Path $scriptsDir 'vdd-device-helper.ps1') -Force
  "staged win10 files:"; Get-ChildItem $win10Dir -File | Select-Object Name,Length | Format-Table -AutoSize | Out-String
  "win10 INF DriverVer: $((Select-String -Path (Join-Path $win10Dir 'ZakoVDD.inf') -Pattern 'DriverVer' | Select-Object -First 1).Line.Trim())"
  "latest INF DriverVer: $((Select-String -Path (Join-Path $scriptsDir 'driver\latest\ZakoVDD.inf') -Pattern 'DriverVer' | Select-Object -First 1).Line.Trim())"
  "helper exists=$(Test-Path (Join-Path $scriptsDir 'vdd-device-helper.ps1')) nefcon exists=$(Test-Path (Join-Path $misc 'tools\nefconw.exe'))"
}

Step 'official helper Install (Win10 build 19045 -> should select driver\win10)' {
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File (Join-Path $scriptsDir 'vdd-device-helper.ps1') -Action Install -Mode Run -ScriptDirectory $scriptsDir
  "helper exit=$LASTEXITCODE"
}

Step 'write 0.7-B0 contract record from actual device' {
  $dev = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',') -match '(?i)Root\\ZakoVDD' } | Select-Object -First 1)
  "zako_device_count=$($dev.Count) instance=$($dev.InstanceId) status=$($dev.Status) problem=$($dev.ProblemCode)"
  $drvVer = ((Get-PnpDeviceProperty -InstanceId $dev.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
  $cer = Join-Path $install 'resources\misc\vdd\driver\win10\ZakoVDD.cer'
  $thumb = ([System.Security.Cryptography.X509Certificates.X509Certificate2]::new($cer)).Thumbprint
  "driver_version=$drvVer cert_thumb=$thumb"
  $k = 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
  if (Test-Path $k) { Remove-Item $k -Recurse -Force }
  New-Item -Path $k -Force | Out-Null
  $props = [ordered]@{
    Schema = '1'; Stage = 'installed'; Source = 'ours'; Driver = 'ZakoVDD'
    HardwareId = 'Root\ZakoVDD'; InfName = 'ZakoVDD.inf'; DriverVersion = [string]$drvVer
    DeviceInstanceId = [string]$dev.InstanceId
    InstalledAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    InstalledBy = '0.7-B0-R-manual-test-harness'
  }
  foreach ($kv in $props.GetEnumerator()) { New-ItemProperty -Path $k -Name $kv.Key -Value $kv.Value -PropertyType String -Force | Out-Null }
  New-ItemProperty -Path $k -Name 'AddedRootCertThumbs' -Value @([string]$thumb) -PropertyType MultiString -Force | Out-Null
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64
}

Step 'verify driver files, packages, cert, ZakoTech' {
  "--- misc tools\vdd staged files ---"
  Get-ChildItem (Join-Path $misc 'tools\vdd') -File -ErrorAction SilentlyContinue | Select-Object Name,Length | Format-Table -AutoSize | Out-String
  "--- misc config ---"
  Get-ChildItem (Join-Path $misc 'config') -File -ErrorAction SilentlyContinue | Select-Object Name,Length | Format-Table -AutoSize | Out-String
  "--- Zako driver package ---"
  $pd = & "$sys\pnputil.exe" /enum-drivers | Out-String
  $blocks = $pd -split "(`r?`n){2,}"
  foreach ($b in $blocks) { if ($b -match '(?i)zakovdd|Zako') { $b } }
  "--- cert Root 0BDD ---"
  & "$sys\certutil.exe" -store Root 0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B
  "--- ZakoTech ---"
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64
  "--- PnP Display ---"
  Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | ForEach-Object {
    $hw = ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    $ver = ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
    "$($_.Status) problem=$($_.ProblemCode) instance=$($_.InstanceId) name=$($_.FriendlyName) hwid=$hw ver=$ver"
  }
}

Step 'start SunshineService and read API status/config/screens' {
  Start-Service SunshineService
  Start-Sleep -Seconds 8
  Get-Service SunshineService | Select-Object Name,Status | Format-Table -AutoSize | Out-String
  $tokPath = Join-Path $cfg 'local-auth.token'
  $tok = (Get-Content $tokPath -Raw).Trim()
  "--- /api/vdd/status ---"
  & "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status
  "`n--- /api/config selected ---"
  $conf = & "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/config | Out-String
  ($conf -split "`n") | Where-Object { $_ -match 'version|output_name|display_devices|device_id' }
  "--- screens ---"
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\screens.ps1' -OutJson 'C:\sml_b0\TC572-retry\R2-after-screens.json' -ShotPath 'C:\sml_b0\TC572-retry\shots\R2-after.jpg'
  "--- sunshine.log tail ---"
  Get-Content (Join-Path $cfg 'sunshine.log') -Encoding UTF8 -Tail 20
}
$lines -join "`n" | Out-File -LiteralPath $log -Encoding utf8
Write-Output "R2-install done log=$log"