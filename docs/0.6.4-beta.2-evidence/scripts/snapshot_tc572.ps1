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
"--- uninstall reg ---"
$un = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'SunMoonLink*' }
foreach ($u in $un) { "uninstall DisplayName=$($u.DisplayName) DisplayVersion=$($u.DisplayVersion) InstallLocation=$($u.InstallLocation)" }
"--- reg ---"
reg query "HKLM\SOFTWARE\SunMoonLink\Vdd" /s 2>&1 | ForEach-Object { $_ }
"--- pnputil 0003 ---"
pnputil /enum-devices /instanceid ROOT\DISPLAY\0003 2>&1 | ForEach-Object { "$_" }
"--- pnp ---"
Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | ForEach-Object { "pnp $($_.Status) $($_.FriendlyName) $($_.InstanceId)" }
"--- files ---"
foreach ($f in 'resources\vdd-assistant\VddAssistant.exe','resources\app.asar','resources\core\smcore.exe','resources\host-teardown.ps1','resources\host-setup.ps1') {
  $p = Join-Path $dir $f
  if (Test-Path $p) { $fi = Get-Item $p; "file $f $($fi.Length) $((Get-FileHash $p -Algorithm SHA256).Hash)" } else { "file $f MISSING" }
}
$conf = Join-Path $dir 'config\sunshine.conf'
if (Test-Path $conf) { "output_name_lines=" + @(Get-Content $conf | Where-Object { $_ -match '^\s*output_name' }).Count }
