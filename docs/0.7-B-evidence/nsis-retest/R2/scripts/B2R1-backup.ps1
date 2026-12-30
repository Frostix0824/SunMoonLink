$ErrorActionPreference='Continue'
$root='C:\sml_retest_R2'
$bk="$root\backup"
$log="$root\logs\B2R1-backup.log"
Start-Transcript -Path $log -Force | Out-Null
function W($m){ Write-Output $m }
W "=== B2-R1 backup @ $(Get-Date -Format o) admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) ==="
foreach($d in @("$bk\reg","$bk\oem73-driver-export","$bk\VirtualDisplayDriver","$bk\pnp","$bk\saved")){ New-Item -ItemType Directory -Force -Path $d | Out-Null }

W "--- pnputil enum-device MTT ---"
& pnputil.exe /enum-devices /instanceid "ROOT\DISPLAY\0002" /properties *>&1 | Tee-Object -FilePath "$bk\pnp\enum-device-ROOT-DISPLAY-0002.txt"

W "--- pnputil export-driver oem73.inf ---"
& pnputil.exe /export-driver oem73.inf "$bk\oem73-driver-export" *>&1 | Tee-Object -FilePath "$bk\pnp\export-driver-oem73.txt"
W "export files:"
Get-ChildItem "$bk\oem73-driver-export" -Recurse -File | ForEach-Object { "$($_.FullName)|$($_.Length)|$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())" } | Tee-Object -FilePath "$bk\pnp\export-driver-oem73-files.txt"

W "--- copy C:\VirtualDisplayDriver ---"
Copy-Item -LiteralPath 'C:\VirtualDisplayDriver' -Destination "$bk\VirtualDisplayDriver" -Recurse -Force
Get-ChildItem "$bk\VirtualDisplayDriver" -Recurse -File | ForEach-Object { "$($_.FullName)|$($_.Length)|$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())" } | Tee-Object -FilePath "$bk\pnp\vdd-dir-copy-files.txt"

W "--- reg export keys ---"
& reg.exe export "HKLM\SYSTEM\CurrentControlSet\Enum\ROOT\DISPLAY\0002" "$bk\reg\enum-ROOT-DISPLAY-0002.reg" /y *>&1 | Tee-Object -FilePath "$bk\pnp\reg-export.txt"
& reg.exe export "HKLM\SYSTEM\CurrentControlSet\Enum\ROOT\DISPLAY" "$bk\reg\enum-ROOT-DISPLAY.reg" /y *>&1 | Tee-Object -FilePath "$bk\pnp\reg-export.txt" -Append
& reg.exe export "HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0004" "$bk\reg\class-display-0004.reg" /y *>&1 | Tee-Object -FilePath "$bk\pnp\reg-export.txt" -Append
& reg.exe export "HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}" "$bk\reg\class-display-all.reg" /y *>&1 | Tee-Object -FilePath "$bk\pnp\reg-export.txt" -Append
& reg.exe export "HKLM\SYSTEM\CurrentControlSet\Enum\ROOT\DISPLAY\0000" "$bk\reg\enum-ROOT-DISPLAY-0000.reg" /y *>&1 | Tee-Object -FilePath "$bk\pnp\reg-export.txt" -Append

W "--- detailed PnP device props ---"
$d=Get-PnpDevice -InstanceId 'ROOT\DISPLAY\0002' -ErrorAction SilentlyContinue
$rows=@()
if($d){
  $d | Select-Object InstanceId,Status,Class,FriendlyName,Present,Problem,ProblemCode | Format-List | Out-String | Write-Output
  foreach($k in 'DEVPKEY_Device_InstanceId','DEVPKEY_Device_HardwareIds','DEVPKEY_Device_CompatibleIds','DEVPKEY_Device_DriverVersion','DEVPKEY_Device_DriverInfPath','DEVPKEY_Device_DriverProvider','DEVPKEY_Device_DriverDate','DEVPKEY_Device_DriverDesc','DEVPKEY_Device_Service','DEVPKEY_Device_ClassGuid','DEVPKEY_Device_ProblemCode','DEVPKEY_Device_ProblemStatus','DEVPKEY_Device_ConfigFlags','DEVPKEY_Device_ContainerId','DEVPKEY_Device_Parent','DEVPKEY_Device_LocationPaths','DEVPKEY_Device_DriverKey'){
    $p=Get-PnpDeviceProperty -InstanceId 'ROOT\DISPLAY\0002' -KeyName $k -ErrorAction SilentlyContinue
    $v=if($p){ ($p.Data -join ',') } else { '' }
    $rows += "$k=$v"
  }
  $rows | Tee-Object -FilePath "$bk\pnp\device-properties-ROOT-DISPLAY-0002.txt"
}
W "--- all display PnP JSON ---"
Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Select-Object InstanceId,Status,Class,FriendlyName,Present,Problem,ProblemCode | ConvertTo-Json -Depth 4 | Set-Content "$bk\pnp\display-pnp.json" -Encoding UTF8
W "--- enum-drivers ---"
& pnputil.exe /enum-drivers *>&1 | Set-Content "$bk\pnp\enum-drivers.txt" -Encoding UTF8
W "--- certs ---"
Get-ChildItem Cert:\LocalMachine\Root | Sort-Object Thumbprint | ForEach-Object { "$($_.Thumbprint)|$($_.Subject)" } | Set-Content "$bk\pnp\certs-root.txt" -Encoding UTF8
Get-ChildItem Cert:\LocalMachine\TrustedPublisher | Sort-Object Thumbprint | ForEach-Object { "$($_.Thumbprint)|$($_.Subject)" } | Set-Content "$bk\pnp\certs-tp.txt" -Encoding UTF8
W "--- saved baseline copy ---"
Get-ChildItem "$root\saved" -File | Copy-Item -Destination "$bk\saved" -Force
W "--- backup tree ---"
Get-ChildItem $bk -Recurse -File | Sort-Object FullName | ForEach-Object { "$($_.FullName.Substring($bk.Length+1))|$($_.Length)|$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())" } | Set-Content "$bk\backup-manifest.txt" -Encoding UTF8
Get-Content "$bk\backup-manifest.txt" | Write-Output
Stop-Transcript | Out-Null