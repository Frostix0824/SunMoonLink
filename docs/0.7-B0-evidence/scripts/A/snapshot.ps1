param([string]$Out = 'C:\sml_b0\snapshot.txt', [string]$Shot = '')
$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$o = @()
$o += "=== snapshot host=$env:COMPUTERNAME user=$($id.Name) admin=$isAdmin time=$(Get-Date -Format o) ==="
$o += "--- exe ---"
$exe = 'C:\Program Files\SunMoonLink\sunshine.exe'
if (Test-Path -LiteralPath $exe) { $fi = Get-Item -LiteralPath $exe; $o += "exe bytes=$($fi.Length) sha256=$((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash) mtime=$($fi.LastWriteTime.ToString('o'))" } else { $o += 'exe=absent' }
$o += "--- services ---"
$o += ((Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('SunshineService','SMLVddAssistant') } | Select-Object Name,State,StartMode,PathName | Format-Table -AutoSize | Out-String -Width 200).Trim())
if (-not (Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('SunshineService','SMLVddAssistant') })) { $o += '(none)' }
$o += "--- sunshine.conf ---"
$c = 'C:\Program Files\SunMoonLink\config\sunshine.conf'
if (Test-Path -LiteralPath $c) { $o += (Get-Content -LiteralPath $c -Raw -Encoding UTF8) } else { $o += 'conf=absent' }
$o += "--- HKLM SunMoonLink Vdd ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- HKLM SunMoonLink Firewall ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Firewall' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- HKLM ZakoTech ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- PnP Display ---"
$devs = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)
$o += ((($devs | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 220)).Trim())
if ($devs.Count -eq 0) { $o += '(none)' }
foreach ($d in $devs) {
  $hw = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
  $inf = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)
  $prob = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_ProblemCode' -ErrorAction SilentlyContinue).Data)
  $o += "$($d.InstanceId) status=$($d.Status) problem=$prob name=$($d.FriendlyName) hwid=$hw inf=$inf"
}
$o += "--- driver store Zako/MTT ---"
$drvOut = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
$blocks = $drvOut -split "`r?`n`r?`n"
$found = 0
foreach ($b in $blocks) { if ($b -match '(?i)Original Name:\s+(zakovdd|mttvdd)\.inf') { $found++; $o += $b.Trim(); $o += '---' } }
$o += "driver_store_matches=$found"
$o += "--- dirs ---"
foreach ($p in @('C:\Program Files\SunMoonLink','C:\VirtualDisplayDriver',"$env:LOCALAPPDATA\SunMoonLink","$env:APPDATA\SunMoonLink",'C:\ProgramData\SunMoonLink')) {
  $o += "$p exists=$(Test-Path -LiteralPath $p)"
}
$o += "--- firewall rules (SunMoonLink) ---"
$o += ((& "$sys\netsh.exe" advfirewall firewall show rule name="SunMoonLink Core (TCP)" 2>&1 | Select-Object -First 4 | Out-String).Trim())
$o += ((& "$sys\netsh.exe" advfirewall firewall show rule name="SunMoonLink Core (UDP)" 2>&1 | Select-Object -First 4 | Out-String).Trim())
$o += "--- screens ---"
if (Test-Path 'C:\sml_b0\screens.ps1') {
  $o += (& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\screens.ps1' -OutJson 'C:\sml_b0\screens.json' 2>&1 | Out-String)
} else { $o += 'screens.ps1 missing' }
if ($Shot) {
  if (Test-Path 'C:\sml_b0\screens.ps1') {
    $o += (& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\screens.ps1' -ShotPath $Shot 2>&1 | Out-String)
  }
}
if (Test-Path 'C:\Program Files\SunMoonLink\config\local-auth.token') {
  $tok = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim()
  $o += "--- api vdd status ---"
  $o += (& "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status 2>&1 | Out-String)
  $o += "--- api config ---"
  $o += (& "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/config 2>&1 | Out-String)
}
$text = $o -join "`n"
[IO.File]::WriteAllText($Out, $text, (New-Object Text.UTF8Encoding($false)))
$text