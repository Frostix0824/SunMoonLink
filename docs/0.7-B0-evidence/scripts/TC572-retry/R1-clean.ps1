$ErrorActionPreference = 'Continue'
$sys = "$env:SystemRoot\System32"
$log = 'C:\sml_b0\TC572-retry\R1-clean.txt'
$lines = [System.Collections.Generic.List[string]]::new()
function Log([string]$m) { $line = "[$(Get-Date -Format o)] $m"; $lines.Add($line); Write-Output $line }
function Step([string]$desc, [scriptblock]$sb) { Log "### $desc"; try { $o = & $sb 2>&1 | Out-String; if ($o.Trim()) { foreach ($l in ($o -split "`r?`n")) { $lines.Add($l); Write-Output $l } } } catch { Log "EXC: $($_.Exception.Message)"; $lines.Add("EXC: $($_.Exception.Message)") } }
$install = 'C:\Program Files\SunMoonLink'
$misc = Join-Path $install 'resources\misc'
$scriptsDir = Join-Path $misc 'vdd'
$cfg = Join-Path $install 'config'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Log "R1 clean start host=$env:COMPUTERNAME user=$(([Security.Principal.WindowsIdentity]::GetCurrent()).Name) admin=$isAdmin os=$([Environment]::OSVersion.VersionString) build=$((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber)"

Step 'BEFORE: record / registry / device / driver packages / cert / service / API' {
  "--- exe ---"
  $exe = Join-Path $install 'sunshine.exe'
  $fi = Get-Item $exe
  "exe bytes=$($fi.Length) sha256=$((Get-FileHash $exe -Algorithm SHA256).Hash)"
  "--- services ---"
  Get-Service SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | Select-Object Name,Status,StartType | Format-Table -AutoSize | Out-String
  "--- HKLM SunMoonLink Vdd ---"
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64
  "--- HKLM ZakoTech ---"
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64
  "--- PnP Display ---"
  Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | ForEach-Object {
    $hw = ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -join ',')
    $ver = ((Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data)
    "$($_.Status) problem=$($_.ProblemCode) instance=$($_.InstanceId) name=$($_.FriendlyName) hwid=$hw ver=$ver"
  }
  "--- Zako driver packages ---"
  (& "$sys\pnputil.exe" /enum-drivers | Out-String) -split "`r?`n" | Select-String -Pattern 'Published Name|Original Name|Provider Name|Class Name|Driver Version' | ForEach-Object { $_.Line.Trim() }
  "--- cert LocalMachine Root 0BDD ---"
  & "$sys\certutil.exe" -store Root 0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B
  "--- misc tree ---"
  Get-ChildItem $misc -Recurse -File -ErrorAction SilentlyContinue | Select-Object FullName,Length | Format-Table -AutoSize | Out-String -Width 200
  "--- API vdd status ---"
  $tok = (Get-Content (Join-Path $cfg 'local-auth.token') -Raw).Trim()
  & "$sys\curl.exe" -sk -m 5 -H "X-Sunshine-Local-Token: $tok" https://127.0.0.1:47990/api/vdd/status
  "`n--- screens ---"
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\screens.ps1' -OutJson 'C:\sml_b0\TC572-retry\R1-before-screens.json' -ShotPath 'C:\sml_b0\TC572-retry\shots\R1-before.jpg'
}

Step 'stop SunshineService before touching VDD driver' {
  Stop-Service SunshineService -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  Get-Service SunshineService -ErrorAction SilentlyContinue | Select-Object Name,Status | Format-Table -AutoSize | Out-String
}

Step 'backup and remove our ZakoVDD record + only recorded cert thumbprint' {
  $recPath = 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
  if (Test-Path $recPath) {
    & "$sys\reg.exe" export 'HKLM\SOFTWARE\SunMoonLink\Vdd' 'C:\sml_b0\TC572-retry\HKLM-Vdd-before-R1.reg' /y
    $rec = Get-ItemProperty -Path $recPath -ErrorAction SilentlyContinue
    "record Stage=$($rec.Stage) Source=$($rec.Source) Driver=$($rec.Driver) HardwareId=$($rec.HardwareId) InfName=$($rec.InfName) DriverVersion=$($rec.DriverVersion) DeviceInstanceId=$($rec.DeviceInstanceId)"
    "record AddedRootCertThumbs=$(@($rec.AddedRootCertThumbs) -join ';')"
    $thumbs = @($rec.AddedRootCertThumbs | Where-Object { $_ })
    foreach ($t in $thumbs) {
      $clean = ([string]$t) -replace '[^0-9A-Fa-f]', ''
      if ($clean.Length -eq 40) {
        "removing cert thumb=$clean"
        & "$sys\certutil.exe" -delstore Root $clean
      } else {
        "skip non-thumb value=$t"
      }
    }
    Remove-Item -Path $recPath -Recurse -Force
    "record key removed"
  } else {
    "record key absent"
  }
}

Step 'official helper Uninstall (Zako VDD device nodes + published Zako packages + ZakoTech)' {
  $helper = Join-Path $scriptsDir 'vdd-device-helper.ps1'
  "helper=$helper exists=$(Test-Path $helper)"
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $helper -Action Uninstall -Mode Run -ScriptDirectory $scriptsDir
  "helper exit=$LASTEXITCODE"
}

Step 'remove only our VDD settings dir (C:\Program Files\SunMoonLink\resources\misc\config) and stale staged tools\vdd' {
  $cfgDir = Join-Path $misc 'config'
  if (Test-Path $cfgDir) { Remove-Item -LiteralPath $cfgDir -Recurse -Force; "removed $cfgDir" } else { "$cfgDir absent" }
  $dist = Join-Path $misc 'tools\vdd'
  if (Test-Path $dist) { Remove-Item -LiteralPath $dist -Recurse -Force; "removed $dist" } else { "$dist absent" }
}

Step 'AFTER: verify clean state (no Zako device/package/record/cert; screens untouched)' {
  "--- HKLM SunMoonLink Vdd ---"
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /s /reg:64
  "--- HKLM ZakoTech ---"
  & "$sys\reg.exe" query 'HKLM\SOFTWARE\ZakoTech' /s /reg:64
  "--- PnP Display ---"
  Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | Select-Object Status,ProblemCode,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 220
  "--- Zako driver packages ---"
  (& "$sys\pnputil.exe" /enum-drivers | Out-String) -split "`r?`n" | Select-String -Pattern 'Published Name|Original Name|Provider Name|Class Name|Driver Version' | ForEach-Object { $_.Line.Trim() }
  "--- cert LocalMachine Root 0BDD ---"
  & "$sys\certutil.exe" -store Root 0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B
  "--- screens ---"
  & "$sys\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_b0\screens.ps1' -OutJson 'C:\sml_b0\TC572-retry\R1-after-screens.json' -ShotPath 'C:\sml_b0\TC572-retry\shots\R1-after.jpg'
}

$lines -join "`n" | Out-File -LiteralPath $log -Encoding utf8
Write-Output "R1-clean done log=$log"