param([string]$SetupPath = 'C:\Users\L\sml0642\SunMoonLink-Setup-0.6.4-beta.2.exe', [string]$LogName = '02_tc572_install.log')
$ErrorActionPreference = 'Continue'
$wd = 'C:\Users\L\sml0642'
$log = "$wd\logs\$LogName"
function W($m) { $m | Out-File -FilePath $log -Append -Encoding utf8 }
"=== elevated install start $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') user=$(whoami) admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) ===" | Out-File -FilePath $log -Encoding utf8
W "setup=$SetupPath size=$((Get-Item $SetupPath).Length) sha256=$((Get-FileHash $SetupPath -Algorithm SHA256).Hash)"
$sw = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process -FilePath $SetupPath -ArgumentList '/S' -PassThru
$exited = $p.WaitForExit(240000)
$sw.Stop()
$el = [math]::Round($sw.Elapsed.TotalSeconds,1)
if ($exited) { W "installer_exit=$($p.ExitCode) elapsed_s=$el" } else { W "installer_TIMEOUT elapsed_s=$el" }
Start-Sleep -Seconds 3
Get-Process SunMoonLink -ErrorAction SilentlyContinue | ForEach-Object { W "killing leftover client pid=$($_.Id)"; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 8

W "--- uninstall registry (after) ---"
$u = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*SunMoonLink*' }
W (($u | Select-Object DisplayName,DisplayVersion,InstallLocation | Format-List | Out-String).Trim())

W "--- installed files ---"
foreach ($f in @(
  'C:\Program Files\SunMoonLink\SunMoonLink.exe',
  'C:\Program Files\SunMoonLink\resources\vdd-assistant\VddAssistant.exe',
  'C:\Program Files\SunMoonLink\tools\vdd-assistant\VddAssistant.exe',
  'C:\Program Files\SunMoonLink\resources\core\smcore.exe',
  'C:\Program Files\SunMoonLink\resources\app.asar',
  'C:\Program Files\SunMoonLink\resources\host-teardown.ps1')) {
  if (Test-Path -LiteralPath $f) {
    $it = Get-Item -LiteralPath $f
    $vi = ''
    if ($f.EndsWith('.exe')) { $vi = " fileversion=$($it.VersionInfo.FileVersion) productversion=$($it.VersionInfo.ProductVersion)" }
    $sha = (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash
    W ("{0} bytes={1} sha256={2} mtime={3:yyyy-MM-dd HH:mm:ss}{4}" -f $f, $it.Length, $sha, $it.LastWriteTime, $vi)
  } else { W "MISSING: $f" }
}

W "--- registry HKLM\SOFTWARE\SunMoonLink\Vdd (after) ---"
W ((& "$env:SystemRoot\System32\reg.exe" query "HKLM\SOFTWARE\SunMoonLink\Vdd" /s /reg:64 2>&1 | Out-String).Trim())
if (Test-Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd') {
  $k = Get-ItemProperty 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
  W "--- property names ---"
  W (($k.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join "`n")
}

W "--- pnputil enum ROOT\DISPLAY\0003 ---"
W ((& "$env:SystemRoot\System32\pnputil.exe" /enum-devices /instanceid "ROOT\DISPLAY\0003" 2>&1 | Out-String).Trim())
W "--- ROOT\DISPLAY\* devices ---"
W ((Get-PnpDevice | Where-Object { $_.InstanceId -like 'ROOT\DISPLAY\*' } | Select-Object InstanceId,Status,FriendlyName,Problem | Format-Table -AutoSize | Out-String -Width 200).Trim())

W "--- services ---"
W ((Get-Service -Name SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | Select-Object Name,Status,StartType | Format-Table -AutoSize | Out-String).Trim())
W "--- screens ---"
Add-Type -AssemblyName System.Windows.Forms
W (([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "screen: $($_.DeviceName) $($_.Bounds.Width)x$($_.Bounds.Height) at($($_.Bounds.X),$($_.Bounds.Y)) primary=$($_.Primary)" }) -join "`n")
W "--- sunshine.conf output_name ---"
if (Test-Path 'C:\Program Files\SunMoonLink\config\sunshine.conf') {
  $c = Get-Content 'C:\Program Files\SunMoonLink\config\sunshine.conf' -ErrorAction SilentlyContinue
  W ("output_name_lines=" + @($c | Where-Object { $_ -match 'output_name' }).Count)
  W ("conf_lines_total=" + @($c).Count)
} else { W "no sunshine.conf" }

W "--- install-log.txt (last 40) ---"
$il = 'C:\Program Files\SunMoonLink\backup\install-log.txt'
if (Test-Path -LiteralPath $il) {
  Copy-Item -LiteralPath $il -Destination "$wd\logs\tc572_install-log_$LogName.txt" -Force
  W ((Get-Content -LiteralPath $il -Encoding utf8 | Select-Object -Last 40) -join "`n")
} else { W "no install-log.txt at $il" }

W "--- assistant.log (last 25) ---"
if (Test-Path -LiteralPath 'C:\ProgramData\SunMoonLink\VddAssistant\assistant.log') {
  W ((Get-Content -LiteralPath 'C:\ProgramData\SunMoonLink\VddAssistant\assistant.log' -Encoding utf8 -Tail 25) -join "`n")
} else { W "no assistant.log" }
W "--- sunshine.log startup/VDD lines (last 15) ---"
$sl = 'C:\Program Files\SunMoonLink\config\sunshine.log'
if (Test-Path -LiteralPath $sl) {
  W ((Select-String -Path $sl -Pattern 'startup|\[VDD\]|block|修复|snapshot|probe' -Encoding UTF8 | Select-Object -Last 15 | ForEach-Object { $_.Line }) -join "`n")
} else { W "no sunshine.log" }
"=== done $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" | Out-File -FilePath $log -Append -Encoding utf8
