$ErrorActionPreference = 'Continue'
$repo = 'D:\dev\SunMoonLink'
$logs = Join-Path $repo 'docs\0.7-B0-evidence\logs'
$shots = Join-Path $repo 'docs\0.7-B0-evidence\screenshots'
$newExe = 'D:\dev_fork\Sunshine-Foundation\build\sunshine.exe'
$install = 'C:\Program Files\SunMoonLink'
$conf = Join-Path $install 'config'
$out = Join-Path $logs 'f-01-before-upgrade.txt'
$sys = "$env:SystemRoot\System32"

function Section([string]$t) { return "`n===== $t @ $(Get-Date -Format o) =====" }
function Get-Sha([string]$p) { if (Test-Path -LiteralPath $p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash } else { '' } }
function Snap {
  $o = @()
  $o += Section 'exe'
  $exe = Join-Path $install 'sunshine.exe'
  if (Test-Path -LiteralPath $exe) { $fi = Get-Item -LiteralPath $exe; $o += "exe=$($fi.FullName) bytes=$($fi.Length) mtime=$($fi.LastWriteTime.ToString('o')) sha256=$(Get-Sha $exe)" }
  $o += Section 'services'
  $o += ((Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('SunshineService','SMLVddAssistant') } | Select-Object Name,State,StartMode,PathName | Format-Table -AutoSize | Out-String -Width 200).Trim())
  $o += Section 'sunshine.conf'
  $c = Join-Path $conf 'sunshine.conf'
  if (Test-Path -LiteralPath $c) { $o += (Get-Content -LiteralPath $c -Raw) }
  $o += Section 'HKLM Vdd record'
  $o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64 2>&1 | Out-String).Trim())
  $o += Section 'HKLM ZakoTech'
  $o += ((& "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64 2>&1 | Out-String).Trim())
  $o += Section 'PnP Display'
  $o += ((Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 220).Trim())
  $o += Section 'PnP display hardware ids / parent'
  foreach ($d in (Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId)) {
    $hw = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    $drv = ((Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data)
    $o += "$($d.InstanceId) status=$($d.Status) problem=$($d.ProblemCode) name=$($d.FriendlyName) hwid=$hw inf=$drv"
  }
  $o += Section 'driver store Zako/MTT'
  $drvOut = (& "$sys\pnputil.exe" /enum-drivers 2>&1 | Out-String)
  $blocks = $drvOut -split "`r?`n`r?`n"
  foreach ($b in $blocks) { if ($b -match '(?i)zako|mtt') { $o += $b.Trim(); $o += '---' } }
  $o += Section 'screens json'
  $sj = Join-Path $logs ('screens-' + (Get-Date -Format 'HHmmss') + '.json')
  $o += (& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'D:\sml_b0_share\screens.ps1' -OutJson $sj 2>&1 | Out-String)
  $o += Section 'api vdd status'
  $tok = (Get-Content (Join-Path $conf 'local-auth.token') -Raw).Trim()
  $o += (& "$sys\curl.exe" -sk -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status 2>&1 | Out-String)
  $o += "`n--- api config ---"
  $o += (& "$sys\curl.exe" -sk -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/config 2>&1 | Out-String)
  return $o
}

# 1) before
$res = @()
$res += "=== FROSTIX 0.7-B0 f upgrade BEFORE @ $(Get-Date -Format o) ==="
$res += Snap
$res -join "`n" | Out-File -LiteralPath $out -Encoding utf8
Copy-Item D:\sml_b0_share\screens.ps1 (Join-Path $repo 'docs\0.7-B0-evidence\scripts\screens.ps1') -Force
Copy-Item D:\sml_b0_share\vddctl.ps1 (Join-Path $repo 'docs\0.7-B0-evidence\scripts\vddctl.ps1') -Force
& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'D:\sml_b0_share\screens.ps1' -OutJson (Join-Path $logs 'f-01-before-screens.json') -ShotPath (Join-Path $shots 'f-01-before.jpg') | Out-File -LiteralPath (Join-Path $logs 'f-01-before-screenshot.txt') -Encoding utf8

# 2) backup old exe and config
$bak = 'D:\dev_fork\_bak\frostix-upgrade-0.7-B0'
New-Item -ItemType Directory -Force -Path $bak | Out-Null
Copy-Item -LiteralPath (Join-Path $install 'sunshine.exe') -Destination (Join-Path $bak 'sunshine-0.4-49.exe') -Force
if (Test-Path -LiteralPath (Join-Path $bak 'config')) { Remove-Item -LiteralPath (Join-Path $bak 'config') -Recurse -Force }
Copy-Item -LiteralPath $conf -Destination (Join-Path $bak 'config') -Recurse -Force
"backup_dir=$bak; sha_backup=$(Get-Sha (Join-Path $bak 'sunshine-0.4-49.exe'))" | Out-File -LiteralPath (Join-Path $logs 'f-01b-backup.txt') -Encoding utf8

# 3) stop service, swap exe, start service
$steps = @()
$steps += "=== swap @ $(Get-Date -Format o) ==="
$steps += (& "$sys\sc.exe" stop SunshineService 2>&1 | Out-String)
$deadline = (Get-Date).AddSeconds(30)
do { Start-Sleep -Milliseconds 500; $svc = Get-Service SunshineService -ErrorAction SilentlyContinue } while ($svc -and $svc.Status -ne 'Stopped' -and (Get-Date) -lt $deadline)
$steps += "service_after_stop=$($svc.Status)"
Get-Process sunshine,sunshinesvc -ErrorAction SilentlyContinue | Select-Object Id,Name,Path | Out-String | ForEach-Object { $steps += $_ }
# stop wrapper may restart? ensure no leftover sunshine
Copy-Item -LiteralPath $newExe -Destination (Join-Path $install 'sunshine.exe') -Force
$steps += "copied_new_exe_bytes=$((Get-Item (Join-Path $install 'sunshine.exe')).Length) sha256=$(Get-Sha (Join-Path $install 'sunshine.exe'))"
$steps += (& "$sys\sc.exe" start SunshineService 2>&1 | Out-String)
Start-Sleep -Seconds 8
$svc = Get-Service SunshineService -ErrorAction SilentlyContinue
$steps += "service_after_start=$($svc.Status)"
$steps += "processes:"
$steps += (Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('sunshine.exe','sunshinesvc.exe') } | Select-Object ProcessId,Name,ExecutablePath | Format-Table -AutoSize | Out-String)
$steps | Out-File -LiteralPath (Join-Path $logs 'f-01c-swap.txt') -Encoding utf8
Write-Output ($steps -join "`n")

# 4) after snapshot
$res2 = @()
$res2 += "=== FROSTIX 0.7-B0 f upgrade AFTER @ $(Get-Date -Format o) ==="
$res2 += Snap
$res2 += Section 'sunshine.log startup and VDD/display lines'
$logPath = Join-Path $conf 'sunshine.log'
if (Test-Path -LiteralPath $logPath) {
  $res2 += (Get-Content -LiteralPath $logPath -Tail 260 -Encoding UTF8 | Where-Object { $_ -match '(?i)VDD|OWNER|Zako|output_name|display|0\.4-50|version|legacy|MTT|f8eb32ab' } | Select-Object -Last 120) -join "`n"
}
$res2 -join "`n" | Out-File -LiteralPath (Join-Path $logs 'f-02-after-upgrade.txt') -Encoding utf8
& "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'D:\sml_b0_share\screens.ps1' -OutJson (Join-Path $logs 'f-02-after-screens.json') -ShotPath (Join-Path $shots 'f-02-after.jpg') | Out-File -LiteralPath (Join-Path $logs 'f-02-after-screenshot.txt') -Encoding utf8
Write-Output 'DONE'