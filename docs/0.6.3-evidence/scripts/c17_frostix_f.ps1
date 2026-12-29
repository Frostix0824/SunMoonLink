# 0.6.3-C1.7 验证 f（自家卸载回归）：FROSTIX 自家安装在位（0.6.3-beta.1 包装、记录 Stage=installed 无 Source），
#   换入新 host-teardown.ps1 后按 installer.nsh 静默路径（保留配置模式）跑卸载，期望 ExitCode 0，
#   设备 / 驱动包 / 证书 / 设置目录全清、记录键消失、屏数不变；随后按 installer.nsh customRemoveFiles 的步骤
#   删掉程序目录并放回保留的 config。
# 输出：docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_f.txt
$ErrorActionPreference = 'Continue'
$wd = 'C:\Users\26736\c17-verify'
New-Item -ItemType Directory -Force -Path $wd | Out-Null
$repo = 'D:\dev\SunMoonLink'
$instDir = 'C:\Program Files\SunMoonLink'
$out = Join-Path $repo 'docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_f.txt'
$log = New-Object System.Collections.ArrayList
function L([string]$s) { [void]$log.Add($s); Write-Output $s }

function Get-Snap([string]$tag) {
  L ("=== SNAP {0} @ {1} ===" -f $tag, (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz'))
  L ("install_dir_exists={0}" -f (Test-Path -LiteralPath $instDir))
  $pn = (@(& "$env:SystemRoot\System32\pnputil.exe" /enum-devices /instanceid 'ROOT\DISPLAY\0002' 2>&1) -join "`n")
  $stateLine = (@($pn -split "`r?`n" | Where-Object { $_ -match 'Status|状态|Driver Name|驱动程序' }) -join ' ; ')
  L ("device_0002: " + $stateLine.Trim())
  $pnp = Get-PnpDevice -InstanceId 'ROOT\DISPLAY\0002' -ErrorAction SilentlyContinue
  L ("device_0002_pnp: " + $(if ($pnp) { "present status=$($pnp.Status)" } else { 'ABSENT' }))
  $pnpM = Get-PnpDevice -InstanceId 'DISPLAY\MTT1337\1&33320f0&38&UID256' -ErrorAction SilentlyContinue
  L ("monitor_node_child_pnp: " + $(if ($pnpM) { "present status=$($pnpM.Status)" } else { 'ABSENT' }))
  L ("oem83_inf_exists={0}" -f (Test-Path -LiteralPath "$env:SystemRoot\INF\oem83.inf"))
  $tp = @(Get-ChildItem Cert:\LocalMachine\TrustedPublisher)
  L ("trustedpub_count={0}" -f $tp.Count)
  foreach ($t in @('7A2146EDB29E2EAD64AFBE7CEAD0B6085D437A32', '4EFC31460C619ECAE59C1BCE2C008036D94C84B8')) {
    $hit = @($tp | Where-Object { $_.Thumbprint -eq $t })
    L ("trustedpub_thumb {0} present={1}" -f $t, ($hit.Count -gt 0))
  }
  L ("settings_dir C:\VirtualDisplayDriver exists={0}" -f (Test-Path -LiteralPath 'C:\VirtualDisplayDriver'))
  Add-Type -AssemblyName System.Windows.Forms
  $scr = @([System.Windows.Forms.Screen]::AllScreens)
  L ("screens_count={0}" -f $scr.Count)
  foreach ($s in $scr) { L ("screen={0} bounds=({1},{2}) {3}x{4} primary={5}" -f $s.DeviceName, $s.Bounds.X, $s.Bounds.Y, $s.Bounds.Width, $s.Bounds.Height, $s.Primary) }
  $regOut = (@(& "$env:SystemRoot\System32\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /reg:64 2>&1) -join "`n")
  L ("reg_vdd_present={0}" -f (-not ($regOut -match 'ERROR|错误')))
  foreach ($ln in ($regOut -split "`r?`n" | Where-Object { $_ -match 'REG_' })) { L ("  " + $ln.Trim()) }
  $svc = @(Get-Service SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name)=$($_.Status)" })
  L ("services: " + $(if ($svc.Count) { $svc -join ' ' } else { '(none)' }))
}

L ("host={0} time={1}" -f $env:COMPUTERNAME, (Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz'))
L ("new_script_sha256={0}" -f (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $repo 'installer\host-teardown.ps1')).Hash)

# ---- 0) 卸载前状态 ----
Get-Snap 'F0-BEFORE'

# ---- 1) 把新 teardown 放进安装目录（备份安装包自带的原文件） ----
$dst = Join-Path $instDir 'resources\host-teardown.ps1'
$bak = Join-Path $wd 'host-teardown.installed-0.6.3-orig.ps1'
if (-not (Test-Path -LiteralPath $bak)) { Copy-Item -LiteralPath $dst -Destination $bak -Force }
Copy-Item -LiteralPath (Join-Path $repo 'installer\host-teardown.ps1') -Destination $dst -Force
L ("deployed: installed_len={0} sha256={1}" -f (Get-Item -LiteralPath $dst).Length, (Get-FileHash -Algorithm SHA256 -LiteralPath $dst).Hash)
L ("backup_of_pkg_orig: {0} len={1} sha256={2}" -f $bak, (Get-Item -LiteralPath $bak).Length, (Get-FileHash -Algorithm SHA256 -LiteralPath $bak).Hash)

# ---- 2) 跑新 teardown（installer.nsh 静默路径：保留配置模式） ----
$logsDir = Join-Path $env:ProgramData 'SunMoonLink\logs'
$before = @(Get-ChildItem -LiteralPath $logsDir -Filter 'uninstall-*.log' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$cmd = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$dst,'-InstallDir',$instDir,'-ServiceName','SunshineService','-ModeReason','C1.7-f-own-uninstall-regression: silent=keep config')
L ("run: powershell.exe " + ($cmd -join ' '))
& powershell.exe @cmd
$rc = $LASTEXITCODE
L ("teardown_exitcode={0}" -f $rc)
$after = @(Get-ChildItem -LiteralPath $logsDir -Filter 'uninstall-*.log' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName } | Where-Object { $before -notcontains $_ })
$newLogs = @($after | Sort-Object { (Get-Item $_).LastWriteTime } -Descending)
if ($newLogs.Count -gt 0) {
  $ulog = $newLogs[0]
  L ("teardown_log={0}" -f $ulog)
  Copy-Item -LiteralPath $ulog -Destination (Join-Path $wd 'c17_frostix_f_uninstall.log') -Force
  L "--- teardown log (full) ---"
  foreach ($ln in (Get-Content -LiteralPath $ulog -Encoding UTF8)) { L $ln }
} else { L "NO NEW UNINSTALL LOG FOUND" }

# ---- 3) 卸载后（teardown 跑完、程序目录还没删）状态 ----
Get-Snap 'F1-AFTER-TEARDOWN'

# ---- 4) 按 installer.nsh customRemoveFiles：保留模式先拷 config 到临时目录，删目录，再放回 config ----
$xdir = Join-Path $env:TEMP 'sml-config-keep'
if (Test-Path -LiteralPath $xdir) { Remove-Item -LiteralPath $xdir -Recurse -Force }
if (Test-Path -LiteralPath (Join-Path $instDir 'config')) {
  & "$env:SystemRoot\System32\xcopy.exe" (Join-Path $instDir 'config') $xdir /E /I /H /Y /Q | Out-Null
  L ("xcopy config to temp rc={0}" -f $LASTEXITCODE)
}
try { Remove-Item -LiteralPath $instDir -Recurse -Force -ErrorAction Stop; L "RMDir INSTDIR ok" } catch { L ("RMDir INSTDIR failed: " + $_.Exception.Message) }
L ("install_dir_exists_after_rmdir={0}" -f (Test-Path -LiteralPath $instDir))
if (Test-Path -LiteralPath $xdir) {
  New-Item -ItemType Directory -Force -Path (Join-Path $instDir 'config') | Out-Null
  & "$env:SystemRoot\System32\xcopy.exe" $xdir (Join-Path $instDir 'config') /E /I /H /Y /Q | Out-Null
  L ("xcopy config back rc={0}" -f $LASTEXITCODE)
  Remove-Item -LiteralPath $xdir -Recurse -Force -ErrorAction SilentlyContinue
}
Get-Snap 'F2-AFTER-REMOVEFILES'

# ---- 5) 程序目录（只剩放回的 config）清单 ----
L ("=== leftover tree of {0} ===" -f $instDir)
if (Test-Path -LiteralPath $instDir) {
  foreach ($i in @(Get-ChildItem -LiteralPath $instDir -Recurse -Force -ErrorAction SilentlyContinue)) { L ("  " + $i.FullName.Substring($instDir.Length)) }
} else { L "  (dir absent)" }

$log | Out-File -LiteralPath $out -Encoding utf8