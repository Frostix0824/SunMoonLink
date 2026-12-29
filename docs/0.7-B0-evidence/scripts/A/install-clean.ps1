param([string]$LogPath = 'C:\sml_b0\A-03-install-clean.txt')
$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$install = 'C:\Program Files\SunMoonLink'
$cfg = Join-Path $install 'config'
$lines = [System.Collections.Generic.List[string]]::new()
function Log([string]$m) { $line = "[$(Get-Date -Format o)] $m"; $lines.Add($line); Write-Output $line }
function Step([string]$desc, [scriptblock]$sb) { Log "### $desc"; try { $o = & $sb 2>&1 | Out-String; if ($o.Trim()) { foreach ($l in ($o -split "`r?`n")) { $lines.Add($l); Write-Output $l } } } catch { Log "EXC: $($_.Exception.Message)" } }

Log "install-clean start host=$env:COMPUTERNAME user=$(([Security.Principal.WindowsIdentity]::GetCurrent()).Name)"
Step 'copy host package and new sunshine.exe' {
  New-Item -ItemType Directory -Force -Path $install, $cfg | Out-Null
  Copy-Item 'C:\sml_b0\host_payload\assets' $install -Recurse -Force
  Copy-Item 'C:\sml_b0\host_payload\config-template' $install -Recurse -Force
  Copy-Item 'C:\sml_b0\host_payload\tools' $install -Recurse -Force
  Copy-Item 'C:\sml_b0\sunshine-0.4-50.exe' (Join-Path $install 'sunshine.exe') -Force
  Copy-Item (Join-Path $install 'config-template\apps.json') (Join-Path $cfg 'apps.json') -Force
  Copy-Item (Join-Path $install 'config-template\sunshine.conf') (Join-Path $cfg 'sunshine.conf') -Force
  Add-Content -LiteralPath (Join-Path $cfg 'sunshine.conf') -Value "sml_client_cert = $env:LOCALAPPDATA\SunMoonLink\client.crt" -Encoding UTF8
  $fi = Get-Item (Join-Path $install 'sunshine.exe')
  "sunshine.exe bytes=$($fi.Length) sha256=$((Get-FileHash $fi.FullName -Algorithm SHA256).Hash)"
  Get-ChildItem $install | Select-Object Name,Length | Format-Table -AutoSize | Out-String
}
Step 'stage and install official ZakoVDD via helper' {
  $stageRoot = Join-Path $install 'resources\misc'
  $scriptsDir = Join-Path $stageRoot 'vdd'
  New-Item -ItemType Directory -Force -Path (Join-Path $scriptsDir 'driver\latest'), (Join-Path $stageRoot 'tools'), (Join-Path $stageRoot 'config') | Out-Null
  Copy-Item 'C:\sml_b0\zako_root\scripts\driver\latest\*' (Join-Path $scriptsDir 'driver\latest') -Force
  Copy-Item 'C:\sml_b0\zako_root\scripts\vdd-device-helper.ps1' $scriptsDir -Force
  Copy-Item 'C:\sml_b0\zako_root\tools\nefconw.exe' (Join-Path $stageRoot 'tools') -Force
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File (Join-Path $scriptsDir 'vdd-device-helper.ps1') -Action Install -Mode Run -ScriptDirectory $scriptsDir
  "helper exit=$LASTEXITCODE"
}
Step 'write HKLM Vdd contract record' {
  $dev = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',') -match '(?i)Root\\ZakoVDD' } | Select-Object -First 1)
  "zako_device_count=$($dev.Count) instance=$($dev.InstanceId) status=$($dev.Status)"
  $drvVer = ((Get-PnpDeviceProperty -InstanceId $dev.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
  $cer = Join-Path $install 'resources\misc\vdd\driver\latest\ZakoVDD.cer'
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
    InstalledBy = '0.7-B0-manual-test-harness'
  }
  foreach ($kv in $props.GetEnumerator()) { New-ItemProperty -Path $k -Name $kv.Key -Value $kv.Value -PropertyType String -Force | Out-Null }
  New-ItemProperty -Path $k -Name 'AddedRootCertThumbs' -Value @([string]$thumb) -PropertyType MultiString -Force | Out-Null
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64
}
Step 'register SunshineService and start' {
  $svcExe = Join-Path $install 'tools\sunshinesvc.exe'
  $svc = Get-Service SunshineService -ErrorAction SilentlyContinue
  if ($svc) { Stop-Service SunshineService -Force -ErrorAction SilentlyContinue; & "$sys\sc.exe" delete SunshineService | Out-Null; Start-Sleep -Seconds 1 }
  New-Service -Name SunshineService -BinaryPathName ('"' + $svcExe + '"') -StartupType Automatic -DisplayName 'Sunshine Service' -Description 'SunMoonLink host service (Sunshine-Foundation core)' | Out-Null
  Set-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\SunshineService' -Name ImagePath -Value ('"' + $svcExe + '"') -Type ExpandString
  & "$sys\sc.exe" start SunshineService
  Start-Sleep -Seconds 8
  Get-Service SunshineService | Select-Object Name,Status,StartType | Format-Table -AutoSize | Out-String
}
Step 'add firewall rules' {
  & "$sys\netsh.exe" advfirewall firewall delete rule name="SunMoonLink Core (TCP)" | Out-Null
  & "$sys\netsh.exe" advfirewall firewall delete rule name="SunMoonLink Core (UDP)" | Out-Null
  & "$sys\netsh.exe" advfirewall firewall add rule name="SunMoonLink Core (TCP)" dir=in action=allow protocol=TCP localport=47984,47989,48010 profile=any
  & "$sys\netsh.exe" advfirewall firewall add rule name="SunMoonLink Core (UDP)" dir=in action=allow protocol=UDP localport=47998-48000 profile=any
}
Step 'wait host api and read vdd status/config' {
  $tokPath = Join-Path $cfg 'local-auth.token'
  for ($i=0; $i -lt 30 -and -not (Test-Path $tokPath); $i++) { Start-Sleep -Milliseconds 500 }
  $tok = (Get-Content $tokPath -Raw).Trim()
  "token_len=$($tok.Length)"
  & "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status
  "`n--- api config ---"
  & "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/config
}
Step 'bootstrap pairing secret via local api' {
  $tok = (Get-Content (Join-Path $cfg 'local-auth.token') -Raw).Trim()
  $pw = 'B0Test2026!'
  $saltHex = '00112233445566778899aabbccddeeff'
  $salt = [byte[]]::new(16); for ($i=0; $i -lt 16; $i++) { $salt[$i] = [Convert]::ToByte($saltHex.Substring($i*2,2),16) }
  $kdf = [System.Security.Cryptography.Rfc2898DeriveBytes]::new($pw, $salt, 100000, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
  $verifier = [Convert]::ToHexString($kdf.GetBytes(32)).ToLower()
  "salt=$saltHex iter=100000 verifier=$verifier"
  $body = @{ salt = $saltHex; iter = 100000; verifier = $verifier; device_name = 'B0TestHost' } | ConvertTo-Json -Compress
  $bf = 'C:\sml_b0\pairbody.json'
  [IO.File]::WriteAllText($bf, $body, (New-Object Text.UTF8Encoding($false)))
  & "$sys\curl.exe" -sk -m 10 -X POST -H "X-Sunshine-Local-Token: $tok" -H "Content-Type: application/json" --data-binary "@$bf" https://127.0.0.1:47990/api/sml/pairing-secret
  "`npair_secret_http_rc=$LASTEXITCODE"
  Start-Sleep -Seconds 1
  & "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status
}
Step 'post-install verification snapshot' {
  Get-Service SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | Select-Object Name,Status | Format-Table -AutoSize | Out-String
  Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 200
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\screens.ps1'
  "--- sunshine.log head/tail ---"
  Get-Content (Join-Path $cfg 'sunshine.log') -Encoding UTF8 -TotalCount 8
  Get-Content (Join-Path $cfg 'sunshine.log') -Encoding UTF8 -Tail 15
}
$lines -join "`n" | Out-File -LiteralPath $LogPath -Encoding utf8
Log "install-clean done log=$LogPath"