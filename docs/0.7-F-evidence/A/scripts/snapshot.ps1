param(
  [string]$Out = 'C:\sml_07f\snapshot.txt',
  [string]$Tag = ''
)
$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$o = @()
$o += "=== snapshot host=$env:COMPUTERNAME tag=$Tag time=$(Get-Date -Format o) ==="
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$o += "user=$($id.Name) admin=$isAdmin os_build=$((Get-CimInstance Win32_OperatingSystem).BuildNumber)"
$o += "--- installed program ---"
$inst = 'C:\Program Files\SunMoonLink'
$o += "install_dir_exists=$(Test-Path -LiteralPath $inst)"
foreach ($f in @('sunshine.exe','SunMoonLink.exe','resources\app.asar','resources\core\smcore.exe','Uninstall SunMoonLink.exe')) {
  $p = Join-Path $inst $f
  if (Test-Path -LiteralPath $p) { $fi = Get-Item -LiteralPath $p; $o += "$f bytes=$($fi.Length) sha256=$((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash) mtime=$($fi.LastWriteTime.ToString('o'))" } else { $o += "$f=absent" }
}
$o += "--- services ---"
$svcs = @(Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('SunshineService','SMLVddAssistant') } | Sort-Object Name)
if ($svcs.Count) { $o += (($svcs | Select-Object Name,State,StartMode,PathName | Format-Table -AutoSize | Out-String -Width 240).Trim()) } else { $o += '(none)' }
$o += "--- installed payload dirs ---"
foreach ($p in @("$inst\resources\vdd","$inst\resources\vdd-assistant","$inst\resources\misc","$inst\tools\vdd-assistant","C:\ProgramData\SunMoonLink\VddAssistant","C:\VirtualDisplayDriver")) {
  $o += "$p exists=$(Test-Path -LiteralPath $p)"
  if (Test-Path -LiteralPath $p) { $o += ((Get-ChildItem -LiteralPath $p -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName.Substring($p.Length).TrimStart('\') + '|' + $_.Length }) -join '; ') }
}
if (Test-Path -LiteralPath $inst) {
  $o += "--- installed vdd dir listing ---"
  $vdd = Join-Path $inst 'resources\vdd'
  if (Test-Path -LiteralPath $vdd) { $o += ((Get-ChildItem -LiteralPath $vdd -Recurse -File -ErrorAction SilentlyContinue | Sort-Object FullName | ForEach-Object { $_.FullName.Substring($vdd.Length).TrimStart('\') + '|' + $_.Length }) -join '; ') }
  $bad = @(Get-ChildItem -LiteralPath $inst -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(MttVDD|VddAssistant)' -or $_.FullName -match '\\vdd-assistant\\' })
  $o += "install_legacy_files=$($bad.Count)" + $(if ($bad.Count) { ' ' + (($bad | ForEach-Object FullName) -join '; ') } else { '' })
}
$o += "--- sunshine.conf & config dir ---"
$cfgDir = Join-Path $inst 'config'
$c = Join-Path $cfgDir 'sunshine.conf'
if (Test-Path -LiteralPath $c) {
  $o += (Get-Content -LiteralPath $c -Raw -Encoding UTF8)
  $o += "output_name_lines=" + (((Get-Content -LiteralPath $c -Encoding UTF8 | Where-Object { $_ -match '^\s*output_name' }) -join ' | '))
  $o += "vdd_key_lines=" + (((Get-Content -LiteralPath $c -Encoding UTF8 | Where-Object { $_ -match '^\s*vdd_' }) -join ' | '))
} else { $o += 'conf=absent' }
if (Test-Path -LiteralPath $cfgDir) { $o += "config_dir_files=" + (((Get-ChildItem -LiteralPath $cfgDir -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object { $_.Name + '|' + $_.Length }) -join '; ')) } else { $o += 'config_dir=absent' }
$o += "--- HKLM SunMoonLink Vdd ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- HKLM SunMoonLink (parent) ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink' /reg:64 2>&1 | Out-String).Trim())
$o += "--- HKLM ZakoTech ---"
$o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64 2>&1 | Out-String).Trim())
$o += "--- PnP Display ---"
$devs = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)
if ($devs.Count) { $o += (($devs | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 220).Trim()) } else { $o += '(none)' }
foreach ($d in $devs) {
  $hw = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
  $inf = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)
  $ver = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
  $prov = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverProvider' -ErrorAction SilentlyContinue).Data)
  $o += "$($d.InstanceId) status=$($d.Status) name=$($d.FriendlyName) hwid=$hw inf=$inf ver=$ver provider=$prov"
}
$o += "--- driver store Zako/MTT ---"
$drvOut = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
$blocks = $drvOut -split "`r?`n`r?`n"
$found = 0
foreach ($b in $blocks) {
  if ($b -match '(?i)Original Name:\s+(zakovdd|mttvdd)\.inf') {
    $found++
    $o += (($b.Trim() -replace "`r?`n", ' | '))
    $o += '---'
  }
}
$o += "driver_store_matches=$found"
$o += "--- certificates (filtered) ---"
foreach ($store in @('Root','TrustedPublisher')) {
  $path = "Cert:\LocalMachine\$store"
  $all = @(Get-ChildItem $path -ErrorAction SilentlyContinue)
  $o += "$store total=$($all.Count)"
  $sel = $all | Where-Object { $_.Subject -match '(?i)Zako|SunMoonLink|SML|MikeTheTech|SignPath|Virtual Display' -or $_.Thumbprint -in @('4EFC1C2A7E0D25E8C9F2D2B3B6BC7B2C0B0D23B8','0BDD3BAB7F7C7C2E7B8F0E5E1D8A3F0D5D8A0B0D','7A219C51D1B2E3F4A5B6C7D8E9F0A1B2C3D4E5F6') }
  foreach ($x in $sel) { $o += "  $store $($x.Thumbprint) $($x.Subject)" }
  $gv = $all | Where-Object { $_.Subject -match '(?i)GameViewer' }
  foreach ($x in $gv) { $o += "  GameViewer($store) $($x.Thumbprint)" }
}
$o += "--- screens ---"
$scr = Join-Path $PSScriptRoot 'screens.ps1'
if (Test-Path -LiteralPath $scr) { $o += (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scr 2>&1 | Out-String).Trim() }
$o += "--- host api (/api/vdd/status, /api/config, /displays) ---"
$tokPath = Join-Path $cfgDir 'local-auth.token'
if (Test-Path -LiteralPath $tokPath) {
  $tok = (Get-Content -LiteralPath $tokPath -Raw).Trim()
  if ($tok) {
    $o += '[vdd/status] ' + (& "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status 2>&1 | Out-String).Trim()
    $o += '[api/config] ' + (& "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/config 2>&1 | Out-String).Trim()
    $o += '[displays] ' + (& "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/displays 2>&1 | Out-String).Trim()
  } else { $o += 'token empty' }
} else { $o += 'local-auth.token=absent' }
$o += "--- client log latest app-start lines ---"
$logDir = Join-Path $env:APPDATA 'SunMoonLink\logs'
if (Test-Path -LiteralPath $logDir) {
  $lf = Get-ChildItem -LiteralPath $logDir -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $o += "latest_log=$($lf.Name) mtime=$($lf.LastWriteTime.ToString('o'))"
  $o += (((Get-Content -LiteralPath $lf.FullName -Encoding UTF8 -ErrorAction SilentlyContinue | Select-String -Pattern '应用启动|VDD|vdd|配对|device' | Select-Object -First 15 | ForEach-Object { $_.Line }) -join "`n"))
} else { $o += 'client log dir absent' }
$o += "--- client config ---"
$cc = Join-Path $env:APPDATA 'SunMoonLink\config.json'
if (Test-Path -LiteralPath $cc) { $o += ((Get-Content -LiteralPath $cc -Raw -Encoding UTF8)) } else { $o += 'client config absent' }
$o += "--- firewall rules ---"
$o += ((& "$sys\netsh.exe" advfirewall firewall show rule name=all 2>&1 | Select-String -Pattern 'SunMoonLink|Sunshine' | ForEach-Object { $_.Line.Trim() } | Select-Object -Unique) -join ' ; ')
$txt = ($o -join "`n")
New-Item -ItemType Directory -Force -Path (Split-Path $Out) | Out-Null
[System.IO.File]::WriteAllText($Out, $txt, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "snapshot_written=$Out bytes=$((Get-Item $Out).Length)"