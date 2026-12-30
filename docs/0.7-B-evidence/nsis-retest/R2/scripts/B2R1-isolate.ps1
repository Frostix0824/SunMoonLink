$ErrorActionPreference='Continue'
$root='C:\sml_retest_R2'
$log="$root\logs\B2R1-isolate.log"
Start-Transcript -Path $log -Force | Out-Null
Write-Output "=== B2-R1 remove residual MTT node @ $(Get-Date -Format o) ==="
Write-Output "--- before removal ---"
Get-PnpDevice -InstanceId 'ROOT\DISPLAY\0002' -ErrorAction SilentlyContinue | Select-Object InstanceId,Status,Class,FriendlyName,Present,Problem,ProblemCode | Format-List | Out-String | Write-Output
Write-Output "--- pnputil remove-device ---"
& pnputil.exe /remove-device "ROOT\DISPLAY\0002" *>&1 | Write-Output
Write-Output "--- after removal: ROOT\DISPLAY\0002 ---"
$d=Get-PnpDevice -InstanceId 'ROOT\DISPLAY\0002' -ErrorAction SilentlyContinue
if($d){ $d | Select-Object InstanceId,Status,Class,FriendlyName,Present,Problem,ProblemCode | Format-List | Out-String | Write-Output } else { Write-Output 'ABSENT' }
Write-Output "--- present display devices ---"
Get-PnpDevice -Class Display -PresentOnly -ErrorAction SilentlyContinue | Select-Object InstanceId,Status,FriendlyName,Problem,ProblemCode | Format-Table -AutoSize | Out-String | Write-Output
Write-Output "--- present devices matching Root\MttVDD or Root\ZakoVDD ---"
$m=@()
foreach($dd in @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue)){
  $hws=(Get-PnpDeviceProperty -InstanceId $dd.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data
  if(($hws -join ',') -match '(?i)Root\\(MttVDD|ZakoVDD)' -or $dd.InstanceId -match '(?i)ROOT\\DISPLAY\\'){ $m += "$($dd.InstanceId)|$($dd.Status)|$($dd.FriendlyName)|$($hws -join ',')" }
}
Write-Output ("matching=" + ($m -join ' ; '))
Write-Output "--- oem73 driver package present? ---"
$drv=(& pnputil.exe /enum-drivers *>&1 | Out-String)
$hit=($drv -split "(`r?`n){2,}") | Where-Object { $_ -match 'Published Name:\s*oem73\.inf' }
Write-Output (($hit -join ' ') -replace "`r?`n",' | ')
Write-Output "--- C:\VirtualDisplayDriver ---"
Get-ChildItem 'C:\VirtualDisplayDriver' -Recurse -File | ForEach-Object { "$($_.FullName)|$($_.Length)|$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())" } | Write-Output
Write-Output "--- registry Enum 0002 exists? ---"
if(Test-Path 'HKLM:\SYSTEM\CurrentControlSet\Enum\ROOT\DISPLAY\0002'){ 'REG_KEY_PRESENT' } else { 'REG_KEY_ABSENT' }
Stop-Transcript | Out-Null