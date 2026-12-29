param(
  [Parameter(Mandatory=$true)][string]$Label,
  [Parameter(Mandatory=$true)][string]$OutDir
)
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$out = Join-Path $OutDir ("{0}.txt" -f $Label)
$lines = New-Object System.Collections.Generic.List[string]
function W([string]$s) { $script:lines.Add($s) }
W "=== SNAPSHOT $Label @ $(Get-Date -Format o) ==="
W "OS: $([Environment]::OSVersion.VersionString) Build=$((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber) User=$env:USERNAME Admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"
W "--- VDD RECORD (HKLM\SOFTWARE\SunMoonLink\Vdd) ---"
$rk = 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
if (Test-Path $rk) {
  $p = Get-ItemProperty -Path $rk
  $p.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | Sort-Object Name | ForEach-Object {
    $v = $_.Value
    if ($v -is [array]) { $v = ($v -join ';') }
    W ("  {0} = {1}" -f $_.Name, $v)
  }
} else { W "  <record key absent>" }
W "--- Zakotech registry ---"
if (Test-Path 'HKLM:\SOFTWARE\ZakoTech') {
  Get-ChildItem 'HKLM:\SOFTWARE\ZakoTech' -Recurse | ForEach-Object {
    $k = $_
    W ("  key: " + $k.Name)
    $pp = Get-ItemProperty -Path $k.PSPath
    $pp.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { W ("    {0} = {1}" -f $_.Name, $_.Value) }
  }
} else { W "  <ZakoTech key absent>" }
W "--- VDD settings files ---"
foreach ($f in @('C:\VirtualDisplayDriver','C:\Program Files\SunMoonLink\config\vdd_settings.xml','C:\ProgramData\SunMoonLink\VddAssistant')) {
  W ("  {0} exists={1}" -f $f, (Test-Path -LiteralPath $f))
}
W "--- SERVICES ---"
foreach ($sn in @('SunshineService','SMLVddAssistant')) {
  $s = Get-Service -Name $sn -ErrorAction SilentlyContinue
  if ($s) {
    $svc = Get-CimInstance Win32_Service -Filter "Name='$sn'" -ErrorAction SilentlyContinue
    W ("  {0}: Status={1} StartMode={2} Path={3}" -f $sn, $s.Status, $svc.StartMode, $svc.PathName)
  } else { W ("  {0}: <absent>" -f $sn) }
}
W "--- PNP DISPLAY DEVICES ---"
Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Sort-Object InstanceId | ForEach-Object {
  $dd = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion','DEVPKEY_Device_DriverInfPath','DEVPKEY_Device_HardwareIds','DEVPKEY_Device_ProblemCode' -ErrorAction SilentlyContinue
  $ver = ($dd | Where-Object KeyName -eq 'DEVPKEY_Device_DriverVersion').Data
  $inf = ($dd | Where-Object KeyName -eq 'DEVPKEY_Device_DriverInfPath').Data
  $hw = ($dd | Where-Object KeyName -eq 'DEVPKEY_Device_HardwareIds').Data -join ','
  $prob = ($dd | Where-Object KeyName -eq 'DEVPKEY_Device_ProblemCode').Data
  W ("  {0} | Status={1} | Class={2} | Friendly={3} | Ver={4} | Inf={5} | Problem={6} | HW={7}" -f $_.InstanceId, $_.Status, $_.Class, $_.FriendlyName, $ver, $inf, $prob, $hw)
}
W "--- PNPUTIL DRIVERS (MttVDD/ZakoVDD/MTT) ---"
$pd = pnputil /enum-drivers 2>&1 | Out-String
$blocks = $pd -split "`r?`n`r?`n"
foreach ($b in $blocks) {
  if ($b -match '(?i)MttVDD|ZakoVDD|MTT|ZakoTech') { W ($b.Trim()); W "" }
}
W "--- CERT STORES ---"
foreach ($store in @('Root','TrustedPublisher')) {
  W ("  [{0}]" -f $store)
  Get-ChildItem "Cert:\LocalMachine\$store" -ErrorAction SilentlyContinue | Where-Object {
    $_.Subject -match '(?i)Zako|Virtual Display|MTT|WDKTestCert' -or $_.Thumbprint -match '(?i)^0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B$'
  } | Sort-Object Thumbprint | ForEach-Object { W ("    {0} | {1}" -f $_.Thumbprint, $_.Subject) }
}
W "--- SCREENS ---"
try {
  Add-Type -AssemblyName System.Windows.Forms | Out-Null
  $sc = [System.Windows.Forms.Screen]::AllScreens
  W ("  System.Windows.Forms.Screen count={0}" -f $sc.Count)
  $sc | ForEach-Object { W ("    {0} Primary={1} Bounds={2}" -f $_.DeviceName, $_.Primary, $_.Bounds) }
} catch { W ("  Screen query failed: " + $_.Exception.Message) }
$mon = Get-CimInstance Win32_DesktopMonitor -ErrorAction SilentlyContinue
W ("  Win32_DesktopMonitor count={0}" -f @($mon).Count)
W "--- CONFIG (output_name / vdd_*) ---"
$cfgPaths = @('C:\Program Files\SunMoonLink\config\sunshine.conf')
foreach ($cp in $cfgPaths) {
  if (Test-Path -LiteralPath $cp) {
    W ("  file: {0}" -f $cp)
    Get-Content -LiteralPath $cp -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\s*(output_name|vdd_)' } | ForEach-Object { W ("    " + $_) }
    W ("    config backup files: " + ((Get-ChildItem (Split-Path $cp) -Filter 'sunshine.conf*' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name) -join ', '))
  } else { W ("  <missing> {0}" -f $cp) }
}
W "--- INSTALL DIR VDD TREE ---"
if (Test-Path 'C:\Program Files\SunMoonLink\resources\vdd') {
  Get-ChildItem 'C:\Program Files\SunMoonLink\resources\vdd' -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { W ("  " + $_.FullName.Substring(30) + " " + $_.Length) }
} else { W "  <resources\vdd absent>" }
W "--- HOST API /api/vdd/status ---"
try {
  $tok = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw -ErrorAction Stop).Trim()
  $r = Invoke-WebRequest -Uri 'https://127.0.0.1:47990/api/vdd/status' -Headers @{ 'X-Sunshine-Local-Token' = $tok } -SkipCertificateCheck -TimeoutSec 5 -ErrorAction Stop
  W ("  HTTP " + $r.StatusCode + " " + $r.Content)
} catch { W ("  failed: " + $_.Exception.Message) }
[IO.File]::WriteAllLines($out, $lines, (New-Object System.Text.UTF8Encoding($false)))
Get-Content $out