# 0.6.3-C1.7 验证 e（负向）：FROSTIX 自家安装在位时，人为让「VDD 记录键」删不掉（对 Everyone 加 Deny Delete ACE，
#   不改脚本逻辑），跑新 host-teardown.ps1，确认仍报 ASSERT FAIL 且非零退出；随后撤掉 ACE、删掉残留记录键，恢复原状。
# 输出：docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_e.txt
$ErrorActionPreference = 'Continue'
$wd = 'C:\Users\26736\c17-verify'
New-Item -ItemType Directory -Force -Path $wd | Out-Null
$repo = 'D:\dev\SunMoonLink'
$instDir = 'C:\Program Files\SunMoonLink'
$out = Join-Path $repo 'docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_e.txt'
$log = New-Object System.Collections.ArrayList
function L([string]$s) { [void]$log.Add($s); Write-Output $s }

function Get-Snap([string]$tag) {
  L ("=== SNAP {0} @ {1} ===" -f $tag, (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz'))
  L ("elevated={0} user={1}" -f ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole('Administrators'), (whoami))
  L ("install_dir_exists={0}" -f (Test-Path -LiteralPath $instDir))
  $pn = (@(& "$env:SystemRoot\System32\pnputil.exe" /enum-devices /instanceid 'ROOT\DISPLAY\0002' 2>&1) -join "`n")
  $stateLine = (@($pn -split "`r?`n" | Where-Object { $_ -match 'Status|状态|Driver Name|驱动程序' }) -join ' ; ')
  L ("device_0002: " + $stateLine.Trim())
  $pnp = Get-PnpDevice -InstanceId 'ROOT\DISPLAY\0002' -ErrorAction SilentlyContinue
  L ("device_0002_pnp: " + $(if ($pnp) { "present status=$($pnp.Status)" } else { 'ABSENT' }))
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
  L ("services: " + ($svc -join ' '))
}

function Get-RecordAclText {
  $rk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\SunMoonLink\Vdd', [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadSubTree, [System.Security.AccessControl.RegistryRights]::ReadPermissions)
  if (-not $rk) { return '(key absent)' }
  $acl = $rk.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
  $txt = (@($acl.GetAccessRules($true, $true, [System.Security.Principal.NTAccount]) | ForEach-Object { "{0} {1} {2}" -f $_.IdentityReference, $_.RegistryRights, $_.AccessControlType }) -join ' | ')
  $rk.Close()
  return $txt
}

L ("host={0} time={1}" -f $env:COMPUTERNAME, (Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz'))
L ("new_script_sha256={0}" -f (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $repo 'installer\host-teardown.ps1')).Hash)

# ---- 0) 前置状态 ----
Get-Snap 'E0-BEFORE'

# ---- 1) 把新 teardown 放进安装目录（先备份原文件） ----
$dst = Join-Path $instDir 'resources\host-teardown.ps1'
$bak = Join-Path $wd 'host-teardown.installed-orig.ps1'
if (-not (Test-Path -LiteralPath $bak)) { Copy-Item -LiteralPath $dst -Destination $bak -Force }
Copy-Item -LiteralPath (Join-Path $repo 'installer\host-teardown.ps1') -Destination $dst -Force
L ("deployed: installed_len={0} sha256={1}" -f (Get-Item -LiteralPath $dst).Length, (Get-FileHash -Algorithm SHA256 -LiteralPath $dst).Hash)
L ("backup_of_orig: {0} len={1} sha256={2}" -f $bak, (Get-Item -LiteralPath $bak).Length, (Get-FileHash -Algorithm SHA256 -LiteralPath $bak).Hash)

# ---- 2) 人为让记录键删不掉：对 Everyone 加 Deny Delete ACE ----
L ("acl_before: " + (Get-RecordAclText))
$rk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\SunMoonLink\Vdd', [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, ([System.Security.AccessControl.RegistryRights]::ChangePermissions -bor [System.Security.AccessControl.RegistryRights]::ReadPermissions))
$acl = $rk.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
$rule = New-Object System.Security.AccessControl.RegistryAccessRule([System.Security.Principal.SecurityIdentifier]::new('S-1-1-0'), [System.Security.AccessControl.RegistryRights]::Delete, [System.Security.AccessControl.AccessControlType]::Deny)
$acl.AddAccessRule($rule)
$rk.SetAccessControl($acl)
$rk.Close()
L ("acl_after_deny: " + (Get-RecordAclText))

# ---- 3) 跑新 teardown（与 installer.nsh 静默路径同样的命令行：保留配置模式，不带 -RemoveConfig） ----
$logsDir = Join-Path $env:ProgramData 'SunMoonLink\logs'
$before = @(Get-ChildItem -LiteralPath $logsDir -Filter 'uninstall-*.log' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$cmd = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$dst,'-InstallDir',$instDir,'-ServiceName','SunshineService','-ModeReason','C1.7-e-negative-test: keep vdd record key on purpose')
L ("run: powershell.exe " + ($cmd -join ' '))
& powershell.exe @cmd
$rc = $LASTEXITCODE
L ("teardown_exitcode={0}" -f $rc)
$after = @(Get-ChildItem -LiteralPath $logsDir -Filter 'uninstall-*.log' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName } | Where-Object { $before -notcontains $_ })
$newLogs = @($after | Sort-Object { (Get-Item $_).LastWriteTime } -Descending)
if ($newLogs.Count -gt 0) {
  $ulog = $newLogs[0]
  L ("teardown_log={0}" -f $ulog)
  Copy-Item -LiteralPath $ulog -Destination (Join-Path $wd 'c17_frostix_e_uninstall.log') -Force
  L "--- teardown log (vdd/ASSERT lines) ---"
  foreach ($ln in (Get-Content -LiteralPath $ulog -Encoding UTF8)) { if ($ln -match 'vdd|ASSERT|uninstall done|WARN|remove vdd') { L $ln } }
} else { L "NO NEW UNINSTALL LOG FOUND" }

# ---- 4) e 之后状态 ----
Get-Snap 'E1-AFTER-E'

# ---- 5) 复原：撤 Deny ACE -> 删掉人为保留的记录键 -> 父键空了也删 ----
$rk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\SunMoonLink\Vdd', [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, ([System.Security.AccessControl.RegistryRights]::ChangePermissions -bor [System.Security.AccessControl.RegistryRights]::ReadPermissions))
$acl = $rk.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
$kill = @($acl.GetAccessRules($true, $false, [System.Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference.Value -eq 'S-1-1-0' -and $_.AccessControlType -eq 'Deny' -and ($_.RegistryRights -band [System.Security.AccessControl.RegistryRights]::Delete) -ne 0 })
foreach ($k in $kill) { [void]$acl.RemoveAccessRuleSpecific($k) }
$rk.SetAccessControl($acl)
$rk.Close()
L ("acl_after_restore: " + (Get-RecordAclText))
try {
  [Microsoft.Win32.Registry]::LocalMachine.DeleteSubKeyTree('SOFTWARE\SunMoonLink\Vdd', $false)
  L "restore: deleted HKLM\SOFTWARE\SunMoonLink\Vdd"
} catch { L ("restore: delete record failed: " + $_.Exception.Message) }
try {
  $pk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\SunMoonLink', $true)
  if ($pk) { $empty = ($pk.SubKeyCount -eq 0 -and $pk.ValueCount -eq 0); $pk.Close(); if ($empty) { [Microsoft.Win32.Registry]::LocalMachine.DeleteSubKeyTree('SOFTWARE\SunMoonLink', $false); L "restore: deleted empty HKLM\SOFTWARE\SunMoonLink" } }
} catch { L ("restore: parent cleanup: " + $_.Exception.Message) }
L ("restore_done: record_key_exists={0}" -f (Test-Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd'))
Get-Snap 'E2-RESTORED-TO-CLEAN'

$log | Out-File -LiteralPath $out -Encoding utf8