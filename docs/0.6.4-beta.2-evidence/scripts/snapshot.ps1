# 0.6.4-beta.2 验收：单机安装前后快照（只读）
param([Parameter(Mandatory=$true)][string]$Tag = 'snap')
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName System.Windows.Forms
"== $Tag $(Get-Date -Format o) =="
$dir = 'C:\Program Files\SunMoonLink'
$exe = Join-Path $dir 'SunMoonLink.exe'
if (Test-Path $exe) { $i = Get-Item $exe; $v = $i.VersionInfo; "exe=$($i.Length) ver=$($v.FileVersion)/$($v.ProductVersion)" } else { "exe=MISSING" }
foreach ($s in 'SMLVddAssistant','SunshineService') {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  if ($svc) { "svc $s $($svc.Status) $($svc.StartType)" } else { "svc $s MISSING" }
}
[System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "screen $($_.DeviceName) $($_.Bounds) primary=$($_.Primary)" }
"--- reg ---"
$key = 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
if (Test-Path $key) {
  $p = Get-ItemProperty $key
  $p.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | Sort-Object Name | ForEach-Object { "vdd $($_.Name)=$($_.Value -join ';')" }
} else { "vdd KEY MISSING" }
"--- uninstall reg ---"
$un = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'SunMoonLink*' }
foreach ($u in $un) { "uninstall DisplayName=$($u.DisplayName) DisplayVersion=$($u.DisplayVersion) InstallLocation=$($u.InstallLocation)" }
"--- pnp ---"
Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | ForEach-Object { "pnp $($_.Status) $($_.FriendlyName) $($_.InstanceId)" }
"--- files ---"
foreach ($f in 'resources\vdd-assistant\VddAssistant.exe','resources\app.asar','resources\core\smcore.exe','resources\host-teardown.ps1','resources\host-setup.ps1') {
  $p = Join-Path $dir $f
  if (Test-Path $p) { $fi = Get-Item $p; "file $f $($fi.Length) $((Get-FileHash $p -Algorithm SHA256).Hash)" } else { "file $f MISSING" }
}