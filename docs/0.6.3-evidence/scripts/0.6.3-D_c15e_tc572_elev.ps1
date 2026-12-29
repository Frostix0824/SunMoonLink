# 0.6.3-D TC572 补验 C1.5 e 用：提权删记录键并用现有 r3 安装包覆盖安装
# 由非管理员用户 tc572\l 通过 run_elev 包装器 Start-Process powershell -Verb RunAs 启动。
param([string]$LogName = '0.6.3-D_c15e_run.txt')
$ErrorActionPreference = 'Continue'
$ev = 'C:\Users\L\sml-c2c'
$log = "$ev\logs\$LogName"
function W($m) { $m | Out-File -FilePath $log -Append -Encoding utf8 }
"=== 0.6.3-D C1.5 e ELEVATED RUN start $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') user=$(whoami) admin=$(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) ===" | Out-File -FilePath $log -Encoding utf8
$regExe = "$env:SystemRoot\System32\reg.exe"
$setup = 'C:\Users\L\Downloads\SunMoonLink-Setup-0.6.3-beta.1-r3.exe'

W "--- STEP 1: record key before delete ---"
$q1 = & $regExe query "HKLM\SOFTWARE\SunMoonLink\Vdd" /s /reg:64 2>&1
W (($q1 | Out-String).Trim())
W "query_exit=$LASTEXITCODE"

W "--- STEP 2: delete record key ---"
$d = & $regExe delete "HKLM\SOFTWARE\SunMoonLink\Vdd" /f /reg:64 2>&1
W (($d | Out-String).Trim())
W "delete_exit=$LASTEXITCODE"
$q2 = & $regExe query "HKLM\SOFTWARE\SunMoonLink\Vdd" /reg:64 2>&1
W "after_delete_query: $(($q2 | Out-String).Trim())"
W "after_delete_query_exit=$LASTEXITCODE"
$q3 = & $regExe query "HKLM\SOFTWARE\SunMoonLink" /reg:64 2>&1
W "parent_query: $(($q3 | Out-String).Trim())"
W "parent_query_exit=$LASTEXITCODE"
Start-Sleep -Seconds 2

W "--- STEP 3: run existing r3 installer /S (overwrite install) ---"
if (Test-Path -LiteralPath $setup) {
  W "setup=$setup bytes=$((Get-Item -LiteralPath $setup).Length) sha256=$((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash)"
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru
  $exited = $p.WaitForExit(240000)
  $sw.Stop()
  if ($exited) { W "installer_exit=$($p.ExitCode) elapsed_s=$([math]::Round($sw.Elapsed.TotalSeconds,1))" } else { W "installer_TIMEOUT elapsed_s=$([math]::Round($sw.Elapsed.TotalSeconds,1))" }
} else { W "SETUP MISSING $setup" }
Start-Sleep -Seconds 3
Get-Process SunMoonLink -ErrorAction SilentlyContinue | ForEach-Object { W "killing leftover client pid=$($_.Id)"; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 8

W "--- STEP 4: AFTER snapshot ---"
W "--- reg query HKLM\SOFTWARE\SunMoonLink\Vdd /s ---"
W (((& $regExe query "HKLM\SOFTWARE\SunMoonLink\Vdd" /s /reg:64 2>&1 | Out-String)).Trim())
if (Test-Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd') {
  $k = Get-ItemProperty 'HKLM:\SOFTWARE\SunMoonLink\Vdd'
  $names = @($k.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object { $_.Name })
  W "record_property_count=$($names.Count)"
  W "record_property_names=$($names -join ',')"
  W "has_PublishedName=$($names -contains 'PublishedName') has_AddedCertThumbs=$($names -contains 'AddedCertThumbs') has_SettingsCreated=$($names -contains 'SettingsCreated') has_SettingsDir=$($names -contains 'SettingsDir') has_InfName=$($names -contains 'InfName') has_DriverVersion=$($names -contains 'DriverVersion') has_MonitorInstanceIds=$($names -contains 'MonitorInstanceIds')"
  W "field_values=$(($names | ForEach-Object { "$_=$($k.PSObject.Properties[$_].Value)" }) -join ' | ')"
}
W "--- pnputil ROOT\DISPLAY\0003 ---"
W (((pnputil /enum-devices /instanceid 'ROOT\DISPLAY\0003' 2>&1 | Out-String)).Trim())
W "--- ROOT\DISPLAY* ---"
W (((Get-PnpDevice | Where-Object { $_.InstanceId -like 'ROOT\DISPLAY\*' } | Select-Object InstanceId,Status,Class,FriendlyName,Problem | Format-Table -AutoSize | Out-String -Width 200)).Trim())
W "--- driver store oem73 ---"
$oem = (pnputil /enum-drivers 2>&1 | Out-String)
W "oem73_present=$($oem -match 'Published Name:\s+oem73\.inf')"
W "oem73_inf_file_exists=$(Test-Path "$env:SystemRoot\INF\oem73.inf")"
W "--- services ---"
W (((Get-Service SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name)=$($_.Status)/$($_.StartType)" }) -join '; '))
W "--- screens ---"
Add-Type -AssemblyName System.Windows.Forms
$sc = [System.Windows.Forms.Screen]::AllScreens
W "screens_count=$($sc.Count)"
$sc | ForEach-Object { W "screen=$($_.DeviceName) ($($_.Bounds.X),$($_.Bounds.Y)) $($_.Bounds.Width)x$($_.Bounds.Height) primary=$($_.Primary)" }
W "--- install dir files ---"
foreach ($f in 'C:\Program Files\SunMoonLink\SunMoonLink.exe','C:\Program Files\SunMoonLink\tools\vdd-assistant\VddAssistant.exe','C:\Program Files\SunMoonLink\resources\vdd-assistant\VddAssistant.exe','C:\Program Files\SunMoonLink\resources\app.asar','C:\Program Files\SunMoonLink\resources\host-teardown.ps1') {
  if (Test-Path -LiteralPath $f) { W "$f bytes=$((Get-Item -LiteralPath $f).Length) sha256=$((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash)" } else { W "MISSING $f" }
}
if (Test-Path 'C:\Program Files\SunMoonLink\config\sunshine.conf') {
  $c = Get-Content 'C:\Program Files\SunMoonLink\config\sunshine.conf' -ErrorAction SilentlyContinue
  W "output_name_lines=$(@($c | Where-Object { $_ -match 'output_name' }).Count)"
}
W "--- install-log.txt (copied + last 80 lines) ---"
$il = 'C:\Program Files\SunMoonLink\backup\install-log.txt'
if (Test-Path -LiteralPath $il) {
  $dst = "$ev\logs\0.6.3-D_c15e_install-log.txt"
  Copy-Item -LiteralPath $il -Destination $dst -Force
  W "install_log_copy=$dst bytes=$((Get-Item $dst).Length) mtime=$((Get-Item $il).LastWriteTime.ToString('s'))"
  W ((Get-Content -LiteralPath $il -Encoding utf8 | Select-Object -Last 80) -join "`n")
} else { W "no install-log.txt" }
W "--- assistant.log tail 15 ---"
if (Test-Path -LiteralPath 'C:\ProgramData\SunMoonLink\VddAssistant\assistant.log') { W ((Get-Content -LiteralPath 'C:\ProgramData\SunMoonLink\VddAssistant\assistant.log' -Encoding utf8 -Tail 15) -join "`n") } else { W "no assistant.log" }
W "--- sunshine.log startup/probe lines last 12 ---"
$sl = 'C:\Program Files\SunMoonLink\config\sunshine.log'
if (Test-Path -LiteralPath $sl) { W ((Select-String -Path $sl -Pattern 'startup|\[VDD\]|block|snapshot|probe' -Encoding utf8 | Select-Object -Last 12 | ForEach-Object { $_.Line }) -join "`n") } else { W "no sunshine.log" }
"=== done $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" | Out-File -FilePath $log -Append -Encoding utf8