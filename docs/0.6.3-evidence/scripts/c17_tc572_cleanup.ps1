# 0.6.3-C1.7 TC572 现场处置：残留程序目录取证 -> 提权只删 C:\Program Files\SunMoonLink -> 前后四项状态对照
# 只删程序目录；不碰 ROOT\DISPLAY\0003、oem73.inf、证书、C:\VirtualDisplayDriver
$ErrorActionPreference = 'Continue'
$wd = 'C:\Users\L\c17-verify'
$out = Join-Path $wd 'c17_tc572_cleanup.txt'
$treeFile = Join-Path $wd 'c17_tc572_residual_tree.txt'
$dir = 'C:\Program Files\SunMoonLink'
$log = New-Object System.Collections.ArrayList
function L([string]$s) { [void]$log.Add($s) }

function Get-Snapshot([string]$tag) {
  L ("=== SNAP {0} @ {1} ===" -f $tag, (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz'))
  L ("install_dir_exists={0}" -f (Test-Path -LiteralPath $dir))
  # 设备 ROOT\DISPLAY\0003
  $pn = & "$env:SystemRoot\System32\pnputil.exe" /enum-devices /instanceid 'ROOT\DISPLAY\0003' 2>&1 | Out-String
  $pnLines = ($pn -split "`r?`n" | Where-Object { $_ -match '实例 ID|Instance ID|状态|Status|驱动程序|Driver' }) -join ' ; '
  L ("device_0003: " + $pnLines.Trim())
  L ("oem73_inf_exists={0}" -f (Test-Path -LiteralPath "$env:SystemRoot\INF\oem73.inf"))
  $ds = @(& "$env:SystemRoot\System32\pnputil.exe" /enum-drivers 2>&1 | Out-String) -join "`n"
  $m = [regex]::Matches($ds, 'oem73\.inf')
  L ("driverstore_oem73_refs={0}" -f $m.Count)
  # 证书：TrustedPublisher 全店指纹摘要 + VDD 相关证书
  $tp = @(Get-ChildItem Cert:\LocalMachine\TrustedPublisher)
  $sha = [Security.Cryptography.SHA256]::Create()
  $dig = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes((($tp | ForEach-Object { $_.Thumbprint } | Sort-Object) -join ',')))).Replace('-','')
  L ("trustedpub_count={0} trustedpub_digest={1}" -f $tp.Count, $dig)
  $vddCerts = @($tp | Where-Object { $_.Subject -match 'SignPath' })
  foreach ($c in $vddCerts) { L ("trustedpub_vdd_cert: Subject={0} Thumbprint={1} NotAfter={2}" -f $c.Subject, $c.Thumbprint, $c.NotAfter) }
  $rootVdd = @(Get-ChildItem Cert:\LocalMachine\Root | Where-Object { $_.Subject -match 'SignPath' })
  foreach ($c in $rootVdd) { L ("root_vdd_cert: Subject={0} Thumbprint={1}" -f $c.Subject, $c.Thumbprint) }
  # 屏数与布局
  Add-Type -AssemblyName System.Windows.Forms
  $scr = @([System.Windows.Forms.Screen]::AllScreens)
  L ("screens_count={0}" -f $scr.Count)
  foreach ($s in $scr) { L ("screen={0} bounds=({1},{2}) {3}x{4} primary={5}" -f $s.DeviceName, $s.Bounds.X, $s.Bounds.Y, $s.Bounds.Width, $s.Bounds.Height, $s.Primary) }
  L ("VirtualDisplayDriver_dir_exists={0}" -f (Test-Path -LiteralPath 'C:\VirtualDisplayDriver'))
  $regOut = (& "$env:SystemRoot\System32\reg.exe" query 'HKLM\SOFTWARE\SunMoonLink\Vdd' /reg:64 2>&1 | Out-String).Trim()
  L ("reg_vdd=" + ($regOut -replace "`r?`n", ' | '))
}

L ("host={0} user={1} elevated={2}" -f $env:COMPUTERNAME, (whoami), ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole('Administrators'))

# ---- 1) 残留目录存在状态 + 目录树清单 ----
L ""
L "=== RESIDUAL DIR BEFORE CLEANUP ==="
L ("dir_exists={0}" -f (Test-Path -LiteralPath $dir))
if (Test-Path -LiteralPath $dir) {
  $items = @(Get-ChildItem -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue)
  $files = @($items | Where-Object { -not $_.PSIsContainer })
  $dirs = @($items | Where-Object { $_.PSIsContainer })
  L ("recursive_entries={0} dirs={1} files={2} total_bytes={3}" -f $items.Count, $dirs.Count, $files.Count, (($files | Measure-Object Length -Sum).Sum))
  $tree = New-Object System.Collections.ArrayList
  [void]$tree.Add(("TREE of {0} @ {1}" -f $dir, (Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz')))
  [void]$tree.Add(("dirs={0} files={1} total_bytes={2}" -f $dirs.Count, $files.Count, (($files | Measure-Object Length -Sum).Sum)))
  [void]$tree.Add("--- top level ---")
  foreach ($i in @(Get-ChildItem -LiteralPath $dir -Force | Sort-Object PSIsContainer, Name)) {
    [void]$tree.Add(("{0} {1,12} {2:yyyy-MM-dd HH:mm:ss} {3}" -f $(if ($i.PSIsContainer) { 'D' } else { 'F' }), $(if ($i.PSIsContainer) { '' } else { $i.Length }), $i.LastWriteTime, $i.Name))
  }
  [void]$tree.Add("--- recursive (dirs then files) ---")
  foreach ($d in @($dirs | Sort-Object FullName)) { [void]$tree.Add(("D " + $d.FullName.Substring($dir.Length))) }
  foreach ($f in @($files | Sort-Object FullName)) { [void]$tree.Add(("F {0,12} {1}" -f $f.Length, $f.FullName.Substring($dir.Length))) }
  $tree | Out-File -LiteralPath $treeFile -Encoding utf8
  L ("tree_file={0} lines={1}" -f $treeFile, $tree.Count)
  L "--- top level ---"
  foreach ($l in ($tree | Select-Object -Skip 2 -First 30)) { L $l }
}

L ""
Get-Snapshot 'BEFORE'

# ---- 2) 提权删除残留程序目录（只删这一个目录） ----
$delScript = Join-Path $wd 'del_residual.ps1'
@'
$ErrorActionPreference = 'Continue'
$dir = 'C:\Program Files\SunMoonLink'
$r = 'C:\Users\L\c17-verify\del_residual_result.txt'
$isAdmin = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')
$lines = @("elevated=$isAdmin user=$(whoami) time=$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')")
if ($isAdmin) {
  try {
    Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction Stop
    $lines += "Remove-Item rc=ok"
  } catch {
    $lines += "Remove-Item error: $($_.Exception.Message)"
  }
  $lines += "dir_exists_after=$(Test-Path -LiteralPath $dir)"
}
$lines | Out-File -LiteralPath $r -Encoding utf8
'@ | Out-File -LiteralPath $delScript -Encoding utf8

Remove-Item (Join-Path $wd 'del_residual_result.txt') -ErrorAction SilentlyContinue
$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$delScript) -Verb RunAs -PassThru
if (-not $p.WaitForExit(120000)) { L "elevated delete TIMEOUT"; try { $p.Kill() } catch {} } else { L ("elevated delete process exit={0}" -f $p.ExitCode) }
L ("del_result: " + ((Get-Content (Join-Path $wd 'del_residual_result.txt') -Encoding UTF8 -ErrorAction SilentlyContinue) -join ' | '))

L ""
L "=== RESIDUAL DIR AFTER CLEANUP ==="
L ("dir_exists={0}" -f (Test-Path -LiteralPath $dir))

L ""
Get-Snapshot 'AFTER'

$log | Out-File -LiteralPath $out -Encoding utf8
$log | ForEach-Object { $_ }