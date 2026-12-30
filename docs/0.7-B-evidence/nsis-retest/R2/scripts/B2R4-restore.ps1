$ErrorActionPreference='Continue'
$root='C:\sml_retest_R2'
$b="$root\backup"
$log="$root\logs\B2-R4\restore.log"
New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null
Start-Transcript -Path $log -Force | Out-Null
Write-Output "=== B2-R4 restore residual MTT baseline @ $(Get-Date -Format o) ==="
function Show-State($tag){
  Write-Output "--- $tag ---"
  foreach($id in 'ROOT\DISPLAY\0000','ROOT\DISPLAY\0001','ROOT\DISPLAY\0002'){
    $d=Get-PnpDevice -InstanceId $id -ErrorAction SilentlyContinue
    if($d){ $p=Get-PnpDeviceProperty -InstanceId $id -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue; "$id|$($d.FriendlyName)|$($d.Status)|$($d.Problem)|$($d.ProblemCode)|$($p.Data)|$($d.InstanceId)" } else { "$id ABSENT" }
  }
  $tp=Get-ChildItem Cert:\LocalMachine\TrustedPublisher | ForEach-Object { $_.Thumbprint }
  Write-Output ("TP=" + ($tp -join ','))
  Write-Output ("ProgramFilesExists=" + (Test-Path 'C:\Program Files\SunMoonLink') + " ProgramDataExists=" + (Test-Path 'C:\ProgramData\SunMoonLink') + " AppDataExists=" + (Test-Path "$env:APPDATA\SunMoonLink") + " VDDDir=" + (Test-Path 'C:\VirtualDisplayDriver\vdd_settings.xml'))
  $svc=Get-Service GTWallService -ErrorAction SilentlyContinue
  if($svc){ $st=(Get-CimInstance Win32_Service -Filter "Name='GTWallService'").StartMode; Write-Output "GTWallService=$($svc.Status)|StartMode=$st" } else { 'GTWallService ABSENT' }
}
Show-State 'start'
Write-Output '--- stop GTWallService temporarily (prevent GT remote driver reinstalling) ---'
$svc=Get-Service GTWallService -ErrorAction SilentlyContinue
if($svc -and $svc.Status -ne 'Stopped'){ Stop-Service GTWallService -Force -ErrorAction Continue; Start-Sleep -Seconds 2 }
Show-State 'after GTWallService stop'
Write-Output '--- re-add backed-up MTT driver package ---'
& pnputil.exe /add-driver "$b\oem73-driver-export\mttvdd.inf" /install *>&1 | ForEach-Object { "pnputil add: $_" }
Write-Output "add rc=$LASTEXITCODE"
Write-Output '--- create MTT device node while display 0001 present ---'
$nef="$root\scripts\nefconw.exe"
& $nef install "$b\oem73-driver-export\mttvdd.inf" 'Root\MttVDD' --no-duplicates *>&1 | ForEach-Object { "nefcon: $_" }
Write-Output "nefcon rc=$LASTEXITCODE"
Start-Sleep -Seconds 3
Show-State 'after nefcon install'
Write-Output '--- disable ROOT\DISPLAY\0002 to Error CM_PROB_DISABLED ---'
& pnputil.exe /disable-device 'ROOT\DISPLAY\0002' *>&1 | ForEach-Object { "pnputil disable: $_" }
Start-Sleep -Seconds 2
Show-State 'after disable MTT'
Write-Output '--- remove GT device 0001 and oem65 ---'
& pnputil.exe /remove-device 'ROOT\DISPLAY\0001' *>&1 | ForEach-Object { "pnputil remove gt: $_" }
& pnputil.exe /delete-driver 'oem65.inf' /uninstall /force *>&1 | ForEach-Object { "pnputil delete oem65: $_" }
Write-Output '--- certs: remove GT 5A1E, re-add SignPath 3CF8 from backed-up cat ---'
$gtThumb='5A1E95AE6379126852C7EBCBED25BA341803D9E6'
$certPath="Cert:\LocalMachine\TrustedPublisher\$gtThumb"
if(Test-Path $certPath){ Remove-Item -LiteralPath $certPath -Force; Write-Output "removed TP $gtThumb" } else { Write-Output "TP $gtThumb already absent" }
Add-Type -AssemblyName System.Security
$bytes=[IO.File]::ReadAllBytes("$b\oem73-driver-export\MttVDD.cat")
$cms=New-Object System.Security.Cryptography.Pkcs.SignedCms
$cms.Decode($bytes)
$target=$cms.Certificates | Where-Object { $_.Thumbprint -eq '3CF8CF26D8BA266C3A483AB7D26D4A818E317D76' } | Select-Object -First 1
if($target){ $store=New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher','LocalMachine'); $store.Open('ReadWrite'); $store.Add($target); $store.Close(); Write-Output "added TP $($target.Thumbprint) $($target.Subject)" } else { Write-Output 'ERROR SignPath cert not found in cat' }
Write-Output '--- restore C:\VirtualDisplayDriver ---'
New-Item -ItemType Directory -Force -Path 'C:\VirtualDisplayDriver' | Out-Null
Copy-Item -LiteralPath "$b\VirtualDisplayDriver\VirtualDisplayDriver\vdd_settings.xml" -Destination 'C:\VirtualDisplayDriver\vdd_settings.xml' -Force
$h=(Get-FileHash 'C:\VirtualDisplayDriver\vdd_settings.xml' -Algorithm SHA256).Hash.ToLower()
Write-Output "vdd_settings hash=$h bytes=$((Get-Item 'C:\VirtualDisplayDriver\vdd_settings.xml').Length)"
Write-Output '--- clean test-harness left-over dirs (empty Program Files SunMoonLink, ProgramData logs, Roaming/Local client caches) ---'
foreach($d in 'C:\Program Files\SunMoonLink',"$env:APPDATA\SunMoonLink","$env:LOCALAPPDATA\SunMoonLink"){
  if(Test-Path -LiteralPath $d){
    $cnt=@(Get-ChildItem -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue).Count
    Write-Output "cleaning $d childCount=$cnt"
    Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue
    Write-Output "removed $d exists=$(Test-Path -LiteralPath $d)"
  }
}
if(Test-Path 'C:\ProgramData\SunMoonLink'){
  $cnt=@(Get-ChildItem 'C:\ProgramData\SunMoonLink' -Recurse -Force -ErrorAction SilentlyContinue).Count
  Write-Output "cleaning C:\ProgramData\SunMoonLink childCount=$cnt (logs already copied to $root\logs\B2-R3)"
  Remove-Item -LiteralPath 'C:\ProgramData\SunMoonLink' -Recurse -Force -ErrorAction SilentlyContinue
  Write-Output "removed ProgramData exists=$(Test-Path 'C:\ProgramData\SunMoonLink')"
}
Show-State 'final'
Write-Output '--- driver store display packages ---'
& pnputil.exe /enum-drivers *>&1 | Select-String -Pattern 'Published Name|原始名称|Original Name|Provider|Version|oem73|mttvdd' -Context 0,4 | Out-String | Write-Output
Stop-Transcript | Out-Null