param([string]$LogPath = 'C:\sml_b0\A-02-clean.txt')
$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$transcript = [System.Collections.Generic.List[string]]::new()
function Log([string]$m) { $line = "[$(Get-Date -Format o)] $m"; $transcript.Add($line); Write-Output $line }
function Run([string]$desc, [scriptblock]$sb) {
  Log "### $desc"
  try { $out = & $sb 2>&1 | Out-String; if ($out.Trim()) { foreach ($l in ($out -split "`r?`n")) { $transcript.Add($l); Write-Output $l } } } catch { Log "EXC: $($_.Exception.Message)" }
}
Log "clean start host=$env:COMPUTERNAME user=$(([Security.Principal.WindowsIdentity]::GetCurrent()).Name)"
Run 'kill client processes' { Get-Process SunMoonLink,sunshine,sunshinesvc,VddAssistant -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }; Start-Sleep -Seconds 2; Get-Process SunMoonLink,sunshine,sunshinesvc,VddAssistant -ErrorAction SilentlyContinue | Select-Object Name,Id }
$un = 'C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe'
if (Test-Path -LiteralPath $un) {
  Log "### run official uninstaller /S: $un"
  $p = Start-Process -FilePath $un -ArgumentList '/S' -PassThru
  $deadline = (Get-Date).AddSeconds(180)
  Start-Sleep -Seconds 3
  while ((Get-Date) -lt $deadline) {
    $proc = Get-Process -Name 'Uninstall SunMoonLink' -ErrorAction SilentlyContinue
    $exeStill = Test-Path -LiteralPath 'C:\Program Files\SunMoonLink\SunMoonLink.exe'
    if (-not $proc -and -not $exeStill) { break }
    Start-Sleep -Milliseconds 1000
  }
  Log "uninstaller wait done launcher_exited=$($p.HasExited) exe_still=$((Test-Path -LiteralPath 'C:\Program Files\SunMoonLink\SunMoonLink.exe')) elapsed_ok=$((Get-Date) -lt $deadline)"
  $ulog = Get-ChildItem 'C:\ProgramData\SunMoonLink\logs\uninstall-*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($ulog) {
    Log "teardown log=$($ulog.FullName)"
    Run 'teardown log key lines' { Get-Content -LiteralPath $ulog.FullName -Encoding UTF8 | Where-Object { $_ -match '(?i)uninstall|vdd|SUMMARY|ASSERT|service|firewall|config|record|device|driver|settings|keep' } }
  } else { Log 'no teardown log found' }
} else { Log "uninstaller not present: $un" }

Run 'stop+delete leftover services' {
  foreach ($svc in @('SunshineService','SMLVddAssistant')) {
    $s = Get-Service -Name $svc -ErrorAction SilentlyContinue
    if ($s) {
      & "$sys\sc.exe" stop $svc
      Start-Sleep -Seconds 2
      & "$sys\sc.exe" delete $svc
    } else { "service $svc absent" }
  }
}
Run 'kill leftover processes again' { Get-Process SunMoonLink,sunshine,sunshinesvc,VddAssistant -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }; Start-Sleep -Seconds 1 }

Run 'zako official helper uninstall' {
  if (Test-Path 'C:\sml_b0\zako_root\scripts\vdd-device-helper.ps1') {
    & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\zako_root\scripts\vdd-device-helper.ps1' -Action Uninstall -ScriptDirectory 'C:\sml_b0\zako_root\scripts'
  } else { 'helper missing' }
}

Run 'manual remove Zako/MTT PnP display devices' {
  $devs = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue)
  foreach ($d in $devs) {
    $hw = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    if ($hw -match '(?i)Root\\ZakoVDD' -or $hw -match '(?i)Root\\MttVDD') {
      "removing $($d.InstanceId) name=$($d.FriendlyName) hwid=$hw"
      & "$sys\pnputil.exe" /remove-device $d.InstanceId
      "pnputil_remove_rc=$LASTEXITCODE"
    }
  }
  Start-Sleep -Seconds 3
  Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 200
}

Run 'manual remove Zako/MTT driver packages from DriverStore' {
  $out = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
  $blocks = $out -split "`r?`n`r?`n"
  foreach ($b in $blocks) {
    if ($b -match '(?i)Original Name:\s+(zakovdd|mttvdd)\.inf') {
      $pub = ''
      if ($b -match '(?im)^\s*Published Name:\s*(oem\d+\.inf)\s*$') { $pub = $Matches[1].Trim() }
      "found package $pub : $($b -replace "`r?`n",' | ')"
      if ($pub) { & "$sys\pnputil.exe" /delete-driver $pub /force; "delete_driver_$pub rc=$LASTEXITCODE" }
    }
  }
}

Run 'remove VirtualDisplayDriver dir and Vdd/ZakoTech registry' {
  if (Test-Path -LiteralPath 'C:\VirtualDisplayDriver') { Remove-Item -LiteralPath 'C:\VirtualDisplayDriver' -Recurse -Force; "removed C:\VirtualDisplayDriver exists_after=$(Test-Path -LiteralPath 'C:\VirtualDisplayDriver')" } else { 'C:\VirtualDisplayDriver absent' }
  & "$sys\reg.exe" delete 'HKLM\SOFTWARE\SunMoonLink\Vdd' /f /reg:64
  & "$sys\reg.exe" delete 'HKLM\SOFTWARE\ZakoTech' /f /reg:64
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /reg:64
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Firewall' /reg:64
}

Run 'remove leftover SunMoonLink dirs' {
  foreach ($p in @('C:\Program Files\SunMoonLink','C:\ProgramData\SunMoonLink',"$env:LOCALAPPDATA\SunMoonLink","$env:APPDATA\SunMoonLink")) {
    if (Test-Path -LiteralPath $p) {
      try { Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop; "removed $p" } catch { "WARN remove $p : $($_.Exception.Message)" }
      "exists_after $p = $(Test-Path -LiteralPath $p)"
    } else { "absent $p" }
  }
}

Run 'remove firewall rules if present' {
  foreach ($n in @('SunMoonLink Core (TCP)','SunMoonLink Core (UDP)')) {
    & "$sys\netsh.exe" advfirewall firewall delete rule name="$n"
  }
}

Run 'final verification' {
  "services:"; Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('SunshineService','SMLVddAssistant') } | Select-Object Name,State | Format-Table -AutoSize | Out-String
  "dirs:"
  foreach ($p in @('C:\Program Files\SunMoonLink','C:\ProgramData\SunMoonLink',"$env:LOCALAPPDATA\SunMoonLink","$env:APPDATA\SunMoonLink",'C:\VirtualDisplayDriver')) { "$p exists=$(Test-Path -LiteralPath $p)" }
  "PnpDisplay:"; Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 200
  foreach ($d in @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)) {
    $hw = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    "$($d.InstanceId) hwid=$hw inf=$((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)"
  }
  "driver store matches:"
  $drvOut = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
  foreach ($b in ($drvOut -split "`r?`n`r?`n")) { if ($b -match '(?i)Original Name:\s+(zakovdd|mttvdd)\.inf') { $b.Trim(); '---' } }
  "reg Vdd/ZakoTech:"
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /reg:64
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /reg:64
}
$transcript -join "`n" | Out-File -LiteralPath $LogPath -Encoding utf8
Log "clean script done log=$LogPath"