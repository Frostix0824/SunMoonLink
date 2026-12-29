param(
  [string]$Out = 'C:\sml_b0\upgrade-d2\snapshot.txt',
  [string]$OutJson = '',
  [string]$Shot = ''
)
$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$o = @()
$o += "=== snapshot host=$env:COMPUTERNAME user=$($id.Name) admin=$isAdmin time=$(Get-Date -Format o) ==="
$o += "os_build=$((Get-CimInstance Win32_OperatingSystem).BuildNumber)"
$o += "--- exe ---"
$exe = 'C:\Program Files\SunMoonLink\sunshine.exe'
if (Test-Path -LiteralPath $exe) { $fi = Get-Item -LiteralPath $exe; $o += "exe bytes=$($fi.Length) sha256=$((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash) mtime=$($fi.LastWriteTime.ToString('o'))" } else { $o += 'exe=absent' }
$o += "--- app version ---"
foreach ($p in @('C:\Program Files\SunMoonLink\resources\app.asar','C:\Program Files\SunMoonLink\resources\app\package.json','C:\Program Files\SunMoonLink\package.json')) {
  if (Test-Path -LiteralPath $p) { $fi = Get-Item -LiteralPath $p; $o += "$p bytes=$($fi.Length) mtime=$($fi.LastWriteTime.ToString('o'))" }
}
$pkg = 'C:\Program Files\SunMoonLink\resources\app.asar.unpacked\package.json'
if (Test-Path -LiteralPath $pkg) { $o += (Get-Content -LiteralPath $pkg -Raw) }
$o += "--- services ---"
$svcs = @(Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('SunshineService','SMLVddAssistant') } | Sort-Object Name)
$o += (($svcs | Select-Object Name,State,StartMode,PathName | Format-Table -AutoSize | Out-String -Width 220).Trim())
if ($svcs.Count -eq 0) { $o += '(none)' }
$o += "--- install tree resources ---"
foreach ($p in @('C:\Program Files\SunMoonLink\resources\vdd','C:\Program Files\SunMoonLink\resources\vdd-assistant','C:\Program Files\SunMoonLink\tools\vdd-assistant','C:\ProgramData\SunMoonLink\VddAssistant','C:\VirtualDisplayDriver')) {
  $o += "$p exists=$(Test-Path -LiteralPath $p)"
  if (Test-Path -LiteralPath $p) { $o += ((Get-ChildItem -LiteralPath $p -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName.Substring($p.Length).TrimStart('\') + "|" + $_.Length }) -join '; ') }
}
$bad = @(Get-ChildItem 'C:\Program Files\SunMoonLink' -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(MttVDD|VddAssistant)' -or $_.FullName -match '\\vdd-assistant\\' })
$o += "install_bad_files=$($bad.Count)" + $(if ($bad.Count) { ' ' + (($bad | ForEach-Object FullName) -join '; ') } else { '' })
$o += "--- sunshine.conf ---"
$c = 'C:\Program Files\SunMoonLink\config\sunshine.conf'
if (Test-Path -LiteralPath $c) { $o += (Get-Content -LiteralPath $c -Raw -Encoding UTF8) } else { $o += 'conf=absent' }
$o += "output_name_lines=" + $(if (Test-Path -LiteralPath $c) { ((Get-Content -LiteralPath $c | Where-Object { $_ -match '^\s*output_name' }) -join ' | ') } else { '(no conf)' })
$o += "vdd_key_lines=" + $(if (Test-Path -LiteralPath $c) { ((Get-Content -LiteralPath $c | Where-Object { $_ -match '^\s*vdd_' }) -join ' | ') } else { '(no conf)' })
$o += "--- HKLM SunMoonLink Vdd ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- HKLM ZakoTech ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- PnP Display ---"
$devs = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)
$o += ((($devs | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 220)).Trim())
if ($devs.Count -eq 0) { $o += '(none)' }
foreach ($d in $devs) {
  $hw = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
  $inf = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)
  $ver = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
  $prob = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_ProblemCode' -ErrorAction SilentlyContinue).Data)
  $o += "$($d.InstanceId) status=$($d.Status) problem=$prob name=$($d.FriendlyName) hwid=$hw inf=$inf ver=$ver"
}
$o += "--- driver store Zako/MTT ---"
$drvOut = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
$blocks = $drvOut -split "`r?`n`r?`n"
$found = 0
foreach ($b in $blocks) { if ($b -match '(?i)Original Name:\s+(zakovdd|mttvdd)\.inf') { $found++; $o += $b.Trim(); $o += '---' } }
$o += "driver_store_matches=$found"
$o += "--- certificates ---"
foreach ($store in @('Root','TrustedPublisher')) {
  foreach ($t in @('0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B','7A2146EDB29E2EAD64AFBE7CEAD0B6085D437A32','4EFC31460C619ECAE59C1BCE2C008036D94C84B8')) {
    $o += "LocalMachine\$store $t present=$(Test-Path "Cert:\LocalMachine\$store\$t")"
  }
}
$o += "--- dirs ---"
foreach ($p in @('C:\Program Files\SunMoonLink','C:\VirtualDisplayDriver',"$env:LOCALAPPDATA\SunMoonLink","$env:APPDATA\SunMoonLink",'C:\ProgramData\SunMoonLink','C:\ProgramData\SunMoonLink\VddAssistant')) {
  $o += "$p exists=$(Test-Path -LiteralPath $p)"
}
$o += "--- screens ---"
$o += (& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\upgrade-d2\screens.ps1' -OutJson $OutJson 2>&1 | Out-String)
if ($Shot) {
  $o += (& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\upgrade-d2\screens.ps1' -ShotPath $Shot 2>&1 | Out-String)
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