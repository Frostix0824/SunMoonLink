param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ServiceName = 'SunshineService'
)

# SunMoonLink core 服务安装：备份现有服务 -> 改指向/新建 -> 铺配置 -> 起服务 -> 防火墙
# 全部系统改动集中在这一个脚本里，安装器只负责调它一次（同一个提权进程）

$ErrorActionPreference = 'Continue'
# 0.3-41：机器上装了 PowerShell 7 时，它的 Modules 目录会出现在 PSModulePath 里，Windows PowerShell 5.1
# 会去加载 PS7 那份 Microsoft.PowerShell.Utility（Manifest 7.0.0.0），结果 5.1 自己的 Get-FileHash 等 cmdlet
# 全都“不存在”。这里把模块路径收回 5.1 自己的目录，并强制重载真正的 Utility 模块。
# 即使重载失败也别中止：关键的哈希计算已改成 .NET 实现，不依赖 cmdlet。
try {
  $smlWsps = @()
  if ($env:USERPROFILE) { $smlWsps += (Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules') }
  if ($env:ProgramFiles) { $smlWsps += (Join-Path $env:ProgramFiles 'WindowsPowerShell\Modules') }
  $smlWsps += (Join-Path $PSHOME 'Modules')
  $env:PSModulePath = ($smlWsps | Where-Object { $_ }) -join ';'
  Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -Force -ErrorAction Stop
} catch { }
$svcExe = Join-Path $InstallDir 'tools\sunshinesvc.exe'
$backupDir = Join-Path $InstallDir 'backup'
$logFile = Join-Path $backupDir 'install-log.txt'

New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
function Write-Log([string]$msg) {
  Add-Content -LiteralPath $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8
}

Write-Log "install begin: InstallDir=$InstallDir svcExe=$svcExe"
if (-not (Test-Path -LiteralPath $svcExe)) { Write-Log "FATAL: sunshinesvc.exe missing"; exit 2 }

# 0.3-33：外部程序一律走绝对路径，不再依赖 PATH。
# 现场复现：PATH 不含 System32 的 shell 里启动安装器，nsExec 里裸写的 sc.exe/netsh.exe 会 ENOENT，
# 安装看起来「成功」但服务没配、防火墙没建 —— 破坏性操作静默失败，用户以为装好了。
# 这里先把要用的系统程序解析成绝对路径并逐个校验：缺一个就写日志 + 非零退出，不硬着头皮往下跑。
# 注意：不是临时补 $env:PATH，PATH 只是被绕开的隐患，这里直接从 SystemRoot 取路径。
$sys32 = Join-Path $env:SystemRoot 'System32'
$sysnative = Join-Path $env:SystemRoot 'Sysnative'

# 0.3-41：32 位（WOW64）上下文里 C:\Windows\System32 会被重定向到 SysWOW64，而 SysWOW64 里没有
# pnputil.exe（这是 64 位专有工具）—— 旧版就死在「required system program missing」上，卸载 ABORTED (exit 5)。
# 兜底顺序：System32（64 位进程直接用）-> Sysnative（32 位进程命中真 System32 的唯一写法）
#          -> Get-Command（PATH 里找）-> 才报 FATAL。缺一个仍然中止，绝不硬着头皮往下跑。
function ConvertTo-System32Path([string]$p) {
  # Sysnative 只是 32 位进程看到的一个别名，指向的仍是 C:\Windows\System32。
  # 日志统一归一化成 System32，方便和「SysWOW64 里到底有没有」这种事对账。
  if (-not $p) { return $p }
  return ($p -replace '(?i)\\Sysnative\\', '\System32\')
}
function Resolve-SystemExe([string]$name) {
  foreach ($dir in @($sys32, $sysnative)) {
    $c = Join-Path $dir $name
    if (Test-Path -LiteralPath $c) { return $c }
  }
  $cmd = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd -and $cmd.Source) { return [string]$cmd.Source }
  Write-Log "FATAL: required system program missing: $(Join-Path $sys32 $name)（System32 / Sysnative / PATH 三处都没有）"
  Write-Log "install ABORTED (exit 3): cannot run $name; nothing further was changed. log=$logFile"
  exit 3
}
$scExe = Resolve-SystemExe 'sc.exe'
$netshExe = Resolve-SystemExe 'netsh.exe'
$regExe = Resolve-SystemExe 'reg.exe'
Write-Log "tool paths (absolute): sc=$(ConvertTo-System32Path $scExe) netsh=$(ConvertTo-System32Path $netshExe) reg=$(ConvertTo-System32Path $regExe)"
Write-Log ("host context: 64-bit-process={0} ps-edition={1}" -f ([Environment]::Is64BitProcess), $PSVersionTable.PSEdition)
# 0.3-41：记录 PowerShell 自身的状况，方便下次一眼看出「cmdlet 缺失」这类环境问题（本次 Get-FileHash 就是这种）。
Write-Log ("ps context: version={0} pshome={1} getfilehash={2} modules={3}" -f $PSVersionTable.PSVersion, $PSHOME,
  [bool](Get-Command Get-FileHash -ErrorAction SilentlyContinue), (@(Get-Module | Select-Object -Expand Name) -join '|'))

# ======================= 0.7-B 虚拟显示器驱动（ZakoVDD）随包安装 =======================
# 本卡把随包虚拟显示器从 MTT VDD 换成 ZakoVDD（0.7-A 定案）：
#   1) 两套载荷按系统版本号选：Win11(CurrentBuildNumber >= 22000) 用 0.18.2；Win10(19045 及以前) 用 0.15.10。
#   2) 载荷/许可/建节点工具逐文件按 tools/vdd-manifest.json 校验 bytes+sha256，任一不符 → 不改任何东西直接 exit 4。
#   3) 证书 ZakoVDD.cer 是 WDKTestCert 自签（SHA1 0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B），
#      必须先进 LocalMachine\Root；先快照同指纹是否原已存在，只导入缺失的，只把本程序新增的指纹记进 AddedRootCertThumbs。
#   4) 建设备节点用随包 nefconw.exe（与主机仓官方 vdd-device-helper.ps1 同一套命令），不禁用、不预创建常驻屏。
#   5) vdd_settings.xml（主机安装目录 config）与 HKLM\SOFTWARE\ZakoTech\ZakoDisplayAdapter\VDDPATH
#      按快照只创建/补我们缺的并记录；卸载只回滚我们新增的，绝不整棵删 HKLM\SOFTWARE\ZakoTech。
#   6) 升级必做：识别并只清「可证明是本程序旧装」的 MTT（旧记录无 Source、InfName=MttVDD.inf 且设备/记录匹配），
#      先备份旧记录/配置/设置目录，再按记录删监视器子节点、设备、oemNN.inf、TrustedPublisher 证书、设置目录；
#      外部/记录缺失/不匹配的 MTT 或同款 ZakoVDD 一律按外部保守跳过，不删不改、不写成 ours。
#   7) 旧 sunshine.conf 的 output_name 命中旧 MTT 时先备份再清空；旧 vdd_* 键只记录（主机已有容错）。
#   8) 成功安装后原子写入 HKLM\SOFTWARE\SunMoonLink\Vdd（64 位视图），字段满足 0.7-B0 主机守卫契约。
#   9) VddAssistant 退场：不再安装 SMLVddAssistant，旧版本残留由本脚本顺带清理。
$vddPayload = Join-Path $InstallDir 'resources\vdd'
$vddManifestPath = Join-Path $vddPayload 'manifest.json'
$vddRecordKey = 'SOFTWARE\SunMoonLink\Vdd'
$upgradeSnapshotPath = Join-Path $env:ProgramData 'SunMoonLink\upgrade-vdd-snapshot.json'   # 0.7-F-R：installer.nsh customInit 在旧卸载器前捕获的旧记录快照
$vddSettingsDir = 'C:\VirtualDisplayDriver'   # 仅旧 MTT 记录使用；ZakoVDD 设置目录是主机安装目录 config
$pnputilExe = Resolve-SystemExe 'pnputil.exe'
$certUtilExe = Join-Path $env:SystemRoot 'System32\certutil.exe'
$VddHwid = 'Root\ZakoVDD'
$VddInfName = 'ZakoVDD.inf'
$VddProvider = 'ZakoTech'
$VddServiceName = 'ZAKO_HDR_FOR_SUNSHINE'
$VddClassGuid = '4d36e968-e325-11ce-bfc1-08002be10318'

function Get-FileSha256([string]$p) {
  for ($i = 1; $i -le 3; $i++) {
    $fs = $null; $sha = $null
    try {
      $fs = [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
      $sha = [System.Security.Cryptography.SHA256]::Create()
      $h = ([System.BitConverter]::ToString($sha.ComputeHash($fs))).Replace('-', '')
      if ($h) { return $h }
      Write-Log "WARN: sha256 empty on attempt $i for $p"
    } catch {
      Write-Log "WARN: sha256 attempt $i failed for $p : $($_.Exception.GetType().Name): $($_.Exception.Message)"
    } finally {
      if ($sha) { $sha.Dispose() }
      if ($fs) { $fs.Dispose() }
    }
    Start-Sleep -Milliseconds 400
  }
  return ''
}

function Read-VddRecord {
  $out = @{}
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $k = $base.OpenSubKey($vddRecordKey, $false)
    if ($k) {
      foreach ($n in $k.GetValueNames()) { $out[$n] = $k.GetValue($n) }
      $k.Close()
    }
    $base.Close()
  } catch { Write-Log "WARN: read vdd record failed: $($_.Exception.Message)" }
  return $out
}

function Remove-VddRecord {
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $k = $base.OpenSubKey($vddRecordKey, $true)
    if ($k) { $k.Close(); $base.DeleteSubKeyTree($vddRecordKey, $false); Write-Log "vdd: record removed: HKLM\$vddRecordKey" }
    $parent = $base.OpenSubKey('SOFTWARE\SunMoonLink', $true)
    if ($parent) {
      $empty = ($parent.SubKeyCount -eq 0 -and $parent.ValueCount -eq 0)
      $parent.Close()
      if ($empty) { $base.DeleteSubKeyTree('SOFTWARE\SunMoonLink', $false) }
    }
    $base.Close()
  } catch { Write-Log "WARN: remove vdd record failed: $($_.Exception.Message)" }
}

# 原子写入：先写 Vdd.pending-<pid>，再删旧 Vdd，用 RegRenameKey 改名；失败退回直接写
if (-not ('SmlVddReg' -as [type])) {
  try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class SmlVddReg {
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern int RegRenameKey(Microsoft.Win32.SafeHandles.SafeRegistryHandle hKey, string lpSubKeyName, string lpNewKeyName);
}
"@ -ErrorAction Stop
  } catch { Write-Log "WARN: compile SmlVddReg failed: $($_.Exception.Message)" }
}

function Set-VddRecordValues([Microsoft.Win32.RegistryKey]$k, [hashtable]$values) {
  foreach ($name in @($values.Keys)) {
    $v = $values[$name]
    if ($null -eq $v) { continue }
    if ($v -is [string[]]) { $k.SetValue($name, [string[]]$v, [Microsoft.Win32.RegistryValueKind]::MultiString) }
    else { $k.SetValue($name, [string]$v, [Microsoft.Win32.RegistryValueKind]::String) }
  }
}

function Set-VddRecordAtomic([hashtable]$values) {
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $parent = $base.CreateSubKey('SOFTWARE\SunMoonLink')
    $tmpName = 'Vdd.pending-' + $PID
    try { $parent.DeleteSubKeyTree($tmpName, $false) } catch { }
    $k = $parent.CreateSubKey($tmpName)
    Set-VddRecordValues $k $values
    try { $k.Flush() } catch { }
    $k.Close()
    $renamed = $false
    try {
      $old = $parent.OpenSubKey('Vdd', $false)
      if ($old) { $old.Close(); $parent.DeleteSubKeyTree('Vdd', $false) }
      if ('SmlVddReg' -as [type]) {
        $rc = [SmlVddReg]::RegRenameKey($parent.Handle, $tmpName, 'Vdd')
        if ($rc -eq 0) { $renamed = $true }
        else { Write-Log "WARN: RegRenameKey rc=$rc, fallback to direct write" }
      }
    } catch { Write-Log "WARN: atomic rename stage failed: $($_.Exception.Message)" }
    if (-not $renamed) {
      $k2 = $parent.CreateSubKey('Vdd')
      Set-VddRecordValues $k2 $values
      try { $k2.Flush() } catch { }
      $k2.Close()
      try { $parent.DeleteSubKeyTree($tmpName, $false) } catch { }
    }
    $parent.Close(); $base.Close()
    Write-Log "vdd: record written (atomic=$renamed)"
    return $true
  } catch {
    Write-Log "WARN: write vdd record failed: $($_.Exception.Message)"
    return $false
  }
}

function Get-HwidDevices([string]$hwid) {
  $out = @()
  $ents = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object {
      (@($_.HardwareID) | Where-Object { $_ -ieq $hwid }).Count -gt 0
    })
  foreach ($e in $ents) {
    $inst = [string]$e.PNPDeviceID
    $ver = ''
    try { $ver = [string]@(Get-PnpDeviceProperty -InstanceId $inst -KeyName 'DEVPKEY_Device_DriverVersion' -ErrorAction SilentlyContinue).Data } catch { }
    $out += [pscustomobject]@{
      InstanceId = $inst; Status = [string]$e.Status; ProblemCode = [int]$e.ConfigManagerErrorCode
      HardwareID = @($e.HardwareID); DriverVersion = $ver; Name = [string]$e.Name
    }
  }
  return $out
}

function Get-DeviceByInstance([string]$instanceId) {
  $hit = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { [string]$_.PNPDeviceID -ieq $instanceId })
  if ($hit.Count -eq 0) { return $null }
  return [pscustomobject]@{ InstanceId = [string]$hit[0].PNPDeviceID; Status = [string]$hit[0].Status; ProblemCode = [int]$hit[0].ConfigManagerErrorCode; HardwareID = @($hit[0].HardwareID) }
}

function Get-DeviceInfName([string]$instanceId) {
  $raw = ''
  try { $raw = [string]@(Get-PnpDeviceProperty -InstanceId $instanceId -KeyName 'DEVPKEY_Device_DriverInfPath' -ErrorAction SilentlyContinue).Data } catch { }
  if (-not $raw) {
    try { $raw = [string]@(Get-CimInstance -ClassName Win32_PnPSignedDriver -ErrorAction SilentlyContinue | Where-Object { [string]$_.DeviceID -eq $instanceId } | Select-Object -First 1).InfName } catch { }
  }
  if ($raw) {
    $leaf = [System.IO.Path]::GetFileName(($raw.Trim() -replace '/', '\'))
    if ($leaf -match '(?i)^oem\d+\.inf$') { return $leaf }
  }
  return ''
}

function Get-StorePackages([string]$infName, [string]$provider) {
  $raw = & $pnputilExe /enum-drivers 2>&1 | Out-String
  $blocks = $raw -split "(?:\r?\n){2,}"
  $found = @()
  foreach ($b in $blocks) {
    if ($b -notmatch '(?m)^\s*(?:Original Name|原始名称)\s*[:：]\s*(.+)$') { continue }
    $origName = $Matches[1].Trim()
    if ($origName -ine $infName) { continue }
    $pub = ''; $prov = ''; $ver = ''
    if ($b -match '(?m)^\s*(?:Published Name|发布名称)\s*[:：]\s*(.+)$') { $pub = $Matches[1].Trim() }
    if ($b -match '(?m)^\s*(?:Provider Name|提供程序名称)\s*[:：]\s*(.+)$') { $prov = $Matches[1].Trim() }
    if ($b -match '(?m)^\s*(?:Driver Version|驱动程序版本)\s*[:：]\s*(.+)$') { $ver = $Matches[1].Trim() }
    if ($provider -and $prov -ine $provider) { Write-Log "vdd: skip store package $pub ($origName) provider=$prov (not ours)"; continue }
    $found += [pscustomobject]@{ PublishedName = $pub; OriginalName = $origName; Provider = $prov; Version = $ver }
  }
  if ($found.Count -eq 0) {
    $found = @(Get-StorePackagesFromInf $infName $provider)
    if ($found.Count -gt 0 -and $raw) { Write-Log "vdd: pnputil 输出无法解析（疑似本地化字段名），改用 INF 文件识别：$($found -join ', ')" }
  }
  return $found
}

function Get-StorePackagesFromInf([string]$infName, [string]$provider) {
  $res = @()
  foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $env:SystemRoot 'INF') -Filter 'oem*.inf' -Force -ErrorAction SilentlyContinue)) {
    try { $txt = [IO.File]::ReadAllText($f.FullName) } catch { continue }
    if ($txt -notmatch '(?im)^\s*Provider\s*=\s*"?([^"\r\n]+)"?') { continue }
    $prov = $Matches[1].Trim()
    if ($prov -match '^%(.+)%$') {
      $tok = $Matches[1]
      if ($txt -match ('(?im)^\s*' + [regex]::Escape($tok) + '\s*=\s*"([^"\r\n]+)"')) { $prov = $Matches[1].Trim() }
    }
    if ($provider -and $prov -ine $provider) { continue }
    $ver = ''
    if ($txt -match '(?im)^\s*DriverVer\s*=\s*[^,\r\n]*,\s*([^\r\n]+)') { $ver = $Matches[1].Trim() }
    $res += [pscustomobject]@{ PublishedName = $f.Name; OriginalName = $infName; Provider = $prov; Version = $ver }
  }
  return $res
}

function Test-InfBelongsTo([string]$publishedName, [string]$marker) {
  if (-not $publishedName) { return $false }
  $p = Join-Path $env:SystemRoot ("INF\$publishedName")
  if (-not (Test-Path -LiteralPath $p)) { return $false }
  try { $txt = [IO.File]::ReadAllText($p) } catch { return $false }
  return ($txt -match ('(?i)' + [regex]::Escape($marker)))
}

function Get-OemNumber([string]$pub) {
  if ($pub -match '(?i)^oem(\d+)\.inf$') { return [int]$Matches[1] }
  return 0
}

function Test-StoreRootThumb([string]$thumb) {
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
  $store.Open('ReadOnly')
  $has = @($store.Certificates | Where-Object { $_.Thumbprint -ieq $thumb }).Count -gt 0
  $store.Close()
  return $has
}

function Test-StoreCert([string]$storeName, [string]$thumb) {
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store($storeName, 'LocalMachine')
  $store.Open('ReadOnly')
  $has = @($store.Certificates | Where-Object { $_.Thumbprint -ieq $thumb }).Count -gt 0
  $store.Close()
  return $has
}

function Add-RootCert([string]$cerPath) {
  $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($cerPath)
  $thumb = $cert.Thumbprint.ToUpper()
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
  $store.Open('ReadWrite')
  try {
    if (@($store.Certificates | Where-Object { $_.Thumbprint -ieq $thumb }).Count -eq 0) { $store.Add($cert) }
  } finally { $store.Close() }
  return $thumb
}

function Remove-RootCert([string]$thumb) {
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
  $store.Open('ReadWrite')
  $removed = 0
  try {
    $hit = @($store.Certificates | Where-Object { $_.Thumbprint -ieq $thumb })
    foreach ($c in $hit) { $store.Remove($c); $removed++ }
  } finally { $store.Close() }
  return $removed
}

function Remove-PublisherCerts([string[]]$thumbs) {
  $removed = @(); $absent = @()
  if (-not $thumbs -or $thumbs.Count -eq 0) { return [pscustomobject]@{ Removed = $removed; Absent = $absent } }
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher', 'LocalMachine')
  $store.Open('ReadWrite')
  try {
    foreach ($tp in $thumbs) {
      if (-not $tp) { continue }
      $hit = @($store.Certificates | Where-Object { $_.Thumbprint -ieq $tp })
      if ($hit.Count -eq 0) { $absent += $tp; continue }
      foreach ($c in $hit) { $store.Remove($c) }
      $removed += $tp
    }
  } finally { $store.Close() }
  return [pscustomobject]@{ Removed = $removed; Absent = $absent }
}

function Get-ScreenCount {
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
    return @([System.Windows.Forms.Screen]::AllScreens).Count
  } catch { return -1 }
}

function Invoke-Nefcon([string]$exe, [string[]]$argList) {
  $quoted = @()
  foreach ($a in $argList) {
    if ($a -match '\s') { $quoted += ('"' + $a + '"') } else { $quoted += $a }
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = ($quoted -join ' ')
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $p = New-Object System.Diagnostics.Process
  $p.StartInfo = $psi
  [void]$p.Start()
  $stdout = $p.StandardOutput.ReadToEnd()
  $stderr = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  foreach ($line in (($stdout + "`n" + $stderr) -split "`r?`n")) {
    if ($line.Trim()) { Write-Log "nefcon: $($line.Trim())" }
  }
  Write-Log "nefcon args=[$($psi.Arguments)] rc=$($p.ExitCode)"
  return $p.ExitCode
}

function Test-OldMttRecordProvablyOurs([hashtable]$rec) {
  if (-not $rec -or $rec.Count -eq 0) { return $false }
  $src = [string]$rec['Source']
  $stage = [string]$rec['Stage']
  $inf = [string]$rec['InfName']
  if ($src -and ($src -ine 'external')) { return $false }
  if ($stage -ieq 'external') { return $false }
  if ($inf -ine 'MttVDD.inf') { return $false }
  $devId = [string]$rec['DeviceInstanceId']
  if ($devId) {
    $ent = Get-DeviceByInstance $devId
    if ($ent -and (@($ent.HardwareID) | Where-Object { $_ -ieq 'Root\MttVDD' }).Count -gt 0) { return $true }
  }
  foreach ($kid in @($rec['MonitorInstanceIds'] | Where-Object { $_ })) {
    $d = @(Get-PnpDevice -InstanceId $kid -ErrorAction SilentlyContinue)
    if ($d.Count -gt 0) { return $true }
  }
  $pub = [string]$rec['PublishedName']
  if ($pub -and (Test-InfBelongsTo $pub 'MttVDD')) { return $true }
  return $false
}

function Invoke-LegacyConfigMigration([hashtable]$oldRec, [string]$bakDir) {
  $conf = Join-Path $InstallDir 'config\sunshine.conf'
  if (-not (Test-Path -LiteralPath $conf)) { Write-Log "0.7-B config migration: sunshine.conf not present, skip"; return }
  $raw = [IO.File]::ReadAllText($conf)
  $before = $raw
  $legacyKeys = @()
  foreach ($m in [regex]::Matches($raw, '(?m)^\s*(vdd_[A-Za-z0-9_]+)\s*=\s*([^\r\n]*)$')) {
    $legacyKeys += ($m.Groups[1].Value + '=' + $m.Groups[2].Value.Trim())
  }
  if ($legacyKeys.Count -gt 0) {
    foreach ($k in $legacyKeys) { Write-Log "0.7-B legacy vdd conf key kept (host tolerant): $k" }
  } else { Write-Log "0.7-B legacy vdd conf keys: none" }
  $om = [regex]::Match($raw, '(?m)^[ \t]*output_name[ \t]*=[ \t]*([^\r\n]*?)[ \t]*\r?$')
  if (-not $om.Success) { Write-Log "0.7-B output_name migration: no output_name key, nothing to do"; return }
  $val = $om.Groups[1].Value.Trim().Trim('"')
  Write-Log "0.7-B output_name migration: before='$val'"
  $hit = $false; $reason = ''
  if ($val -match '(?i)mtt|virtual[ _-]*display') { $hit = $true; $reason = 'hit-mtt-name' }
  elseif ($val -ieq [string]$oldRec['DeviceInstanceId']) { $hit = $true; $reason = 'hit-record-device-instance' }
  else {
    foreach ($kid in @($oldRec['MonitorInstanceIds'] | Where-Object { $_ })) { if ($val -ieq $kid) { $hit = $true; $reason = 'hit-record-monitor-instance' } }
  }
  if (-not $hit -and $val -match '^\{[0-9a-fA-F\-]{36}\}$') {
    $devMatch = $false; $apiOk = $false; $matchName = ''
    try {
      $tokPath = Join-Path $InstallDir 'config\local-auth.token'
      if (Test-Path -LiteralPath $tokPath) {
        $tok = (Get-Content -LiteralPath $tokPath -Raw).Trim()
        if ($tok) {
          $curlExe = Join-Path $env:SystemRoot 'System32\curl.exe'
          $resp = & $curlExe -sk -m 3 -H "X-Sunshine-Local-Token: $tok" 'https://127.0.0.1:47990/api/config' 2>$null | Out-String
          if ($resp -and $resp.Trim().StartsWith('{')) {
            $apiOk = $true
            $j = $resp | ConvertFrom-Json
            foreach ($d in @($j.display_devices)) {
              if ([string]$d.device_id -ieq $val) { $devMatch = $true; $matchName = [string]$d.friendly_name }
            }
          }
        }
      }
    } catch { Write-Log "0.7-B output_name: host api probe failed: $($_.Exception.Message)" }
    if ($devMatch) {
      if ($matchName -match '(?i)mtt|virtual[ _-]*display') { $hit = $true; $reason = "hit-enumerated-mtt-display($matchName)" }
      else { Write-Log "0.7-B output_name='$val' matches present non-MTT display '$matchName' -> preserved" }
    } elseif (Test-OldMttRecordProvablyOurs $oldRec) {
      $hit = $true
      if ($apiOk) { $reason = 'old-mtt-record-ours-and-output-not-enumerated' }
      else { $reason = 'old-mtt-record-ours-host-api-unavailable-output-not-verified-present' }
    } else {
      Write-Log "0.7-B output_name='$val' not matched to old MTT -> preserved"
    }
  }
  if (-not $hit) {
    Write-Log "0.7-B output_name migration: kept (not old MTT) value='$val'"
    return
  }
  # 备份（整份 sunshine.conf 已由调用方在迁移前另存；这里再存一份专门的前后文件）
  try {
    [IO.File]::WriteAllText((Join-Path $bakDir 'sunshine.conf.before-output-migration'), $before, (New-Object System.Text.UTF8Encoding($false)))
  } catch { Write-Log "WARN: backup sunshine.conf before output migration failed: $($_.Exception.Message)"; return }
  $after = [regex]::Replace($raw, '(?m)^[ \t]*output_name[ \t]*=[^\r\n]*(?:\r?\n|$)', '')
  try {
    [IO.File]::WriteAllText($conf, $after, (New-Object System.Text.UTF8Encoding($false)))
  } catch {
    Write-Log "ERROR: 0.7-B output_name migration write failed, config untouched: $($_.Exception.Message)"
    return
  }
  Write-Log "0.7-B output_name migration: hit reason=$reason; before='$val' after=(removed; backup=" + (Join-Path $bakDir 'sunshine.conf.before-output-migration') + ")"
}

function Remove-LegacyMtt([hashtable]$rec, [string]$bakDir) {
  $why = '0.7-B upgrade migration: remove old MTT provably installed by this program'
  Write-Log "vdd: legacy MTT cleanup begin ($why)"
  Write-Log ("vdd: legacy record = " + (($rec.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; '))
  $recDev = [string]$rec['DeviceInstanceId']
  $recPub = [string]$rec['PublishedName']
  $recCerts = @($rec['AddedCertThumbs'] | Where-Object { $_ })
  $recKids = @($rec['MonitorInstanceIds'] | Where-Object { $_ })
  $settingsCreated = [string]$rec['SettingsCreated']
  $settingsDirRec = [string]$rec['SettingsDir']
  if (-not $settingsDirRec) { $settingsDirRec = $vddSettingsDir }

  # 清理前读数
  Write-Log "vdd: legacy before: devices=$( (@(Get-HwidDevices 'Root\MttVDD') | ForEach-Object { "$($_.InstanceId)[$($_.Status)]" }) -join ',' )"
  Write-Log "vdd: legacy before: store=$( (@(Get-StorePackages 'MttVDD.inf' '') | ForEach-Object { "$($_.PublishedName)[$($_.Provider) $($_.Version)]" }) -join ',' )"
  foreach ($tp in $recCerts) { Write-Log "vdd: legacy before: TrustedPublisher thumb $tp present=$(Test-StoreCert 'TrustedPublisher' $tp)" }
  Write-Log "vdd: legacy before: settings dir '$settingsDirRec' exists=$(Test-Path -LiteralPath $settingsDirRec)"

  # 1) 监视器子节点（只删记录里且硬件 ID 带 MTT 的）
  foreach ($child in $recKids) {
    $d = @(Get-PnpDevice -InstanceId $child -ErrorAction SilentlyContinue)
    if ($d.Count -eq 0) { Write-Log "vdd: legacy monitor node already gone: $child"; continue }
    $hw = ''
    try { $hw = [string]@(Get-PnpDeviceProperty -InstanceId $child -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data } catch { }
    if ($hw -and ($hw -notmatch '(?i)MTT')) { Write-Log "vdd: legacy monitor node $child hardware='$hw' not MTT, skip"; continue }
    & $pnputilExe /remove-device $child 2>&1 | ForEach-Object { Write-Log "vdd: legacy remove-device($child): $_" }
    Write-Log "vdd: legacy remove-device($child) rc=$LASTEXITCODE"
  }

  # 2) 设备实例（只认记录实例且硬件 ID 必须是 Root\MttVDD）
  if ($recDev) {
    $ent = Get-DeviceByInstance $recDev
    if (-not $ent) { Write-Log "vdd: legacy device already gone: $recDev" }
    elseif ((@($ent.HardwareID) | Where-Object { $_ -ieq 'Root\MttVDD' }).Count -eq 0) { Write-Log "vdd: legacy recorded device $recDev hardware mismatch, left untouched" }
    else {
      & $pnputilExe /remove-device $recDev 2>&1 | ForEach-Object { Write-Log "vdd: legacy remove-device($recDev): $_" }
      Write-Log "vdd: legacy remove-device($recDev) rc=$LASTEXITCODE"
      $sw = [Diagnostics.Stopwatch]::StartNew()
      while ((Get-DeviceByInstance $recDev) -and $sw.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 300 }
    }
  }

  # 3) 驱动包（只按记录 PublishedName 且 INF 内容确认 MttVDD）
  if ($recPub) {
    if (-not (Test-Path -LiteralPath (Join-Path $env:SystemRoot "INF\$recPub"))) { Write-Log "vdd: legacy package already absent: $recPub" }
    elseif (-not (Test-InfBelongsTo $recPub 'MttVDD')) { Write-Log "vdd: legacy recorded package $recPub is not MttVDD.inf content, skip" }
    else {
      & $pnputilExe /delete-driver $recPub /uninstall /force 2>&1 | ForEach-Object { Write-Log "vdd: legacy delete-driver($recPub): $_" }
      Write-Log "vdd: legacy delete-driver($recPub) rc=$LASTEXITCODE"
    }
  }

  # 4) 证书：只按旧记录 AddedCertThumbs 从 LocalMachine\TrustedPublisher 删
  $certRes = Remove-PublisherCerts $recCerts
  if ($certRes.Removed.Count -gt 0) { Write-Log ("vdd: legacy publisher certs removed: " + ($certRes.Removed -join ', ')) }
  if ($certRes.Absent.Count -gt 0) { Write-Log ("vdd: legacy publisher certs already absent: " + ($certRes.Absent -join ', ')) }
  if ($recCerts.Count -eq 0) { Write-Log "vdd: legacy record has no AddedCertThumbs, no cert removed" }

  # 5) 设置目录：SettingsCreated=1 才删（外部/缺失按保守跳过）
  if ($settingsCreated -eq '1') {
    if (Test-Path -LiteralPath $settingsDirRec) {
      try { Remove-Item -LiteralPath $settingsDirRec -Recurse -Force -ErrorAction Stop; Write-Log "vdd: legacy settings dir removed: $settingsDirRec" }
      catch { Write-Log "WARN: legacy settings dir remove failed $settingsDirRec : $($_.Exception.Message)" }
    } else { Write-Log "vdd: legacy settings dir already absent: $settingsDirRec" }
  } else {
    Write-Log "vdd: legacy SettingsCreated='$settingsCreated' != 1, settings dir left untouched: $settingsDirRec"
  }

  # 清理后读数
  Write-Log "vdd: legacy after: devices=$( (@(Get-HwidDevices 'Root\MttVDD') | ForEach-Object { "$($_.InstanceId)[$($_.Status)]" }) -join ',' )"
  Write-Log "vdd: legacy after: store=$( (@(Get-StorePackages 'MttVDD.inf' '') | ForEach-Object { "$($_.PublishedName)" }) -join ',' )"
  foreach ($tp in $recCerts) { Write-Log "vdd: legacy after: TrustedPublisher thumb $tp present=$(Test-StoreCert 'TrustedPublisher' $tp)" }
  Write-Log "vdd: legacy after: settings dir '$settingsDirRec' exists=$(Test-Path -LiteralPath $settingsDirRec)"
  Write-Log "vdd: legacy MTT cleanup done"
}

function Test-VddPayloadAndLicense([string]$manifestPath, [string]$dir, [string]$payloadKey) {
  $bad = 0
  if (-not (Test-Path -LiteralPath $manifestPath)) { Write-Log "vdd payload verify FAIL: manifest missing: $manifestPath"; return $null }
  try { $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { Write-Log "vdd payload verify FAIL: manifest unreadable: $($_.Exception.Message)"; return $null }
  if ([int]$manifest.schema -ne 2) { Write-Log "vdd payload verify FAIL: manifest schema=$($manifest.schema) (expect 2)"; return $null }
  $pl = $manifest.payloads.$payloadKey
  if (-not $pl) { Write-Log "vdd payload verify FAIL: payload '$payloadKey' not in manifest"; return $null }
  $plDir = Join-Path $dir ([string]$pl.dir)
  $fileLeaves = @()
  foreach ($f in @($pl.files)) {
    $rel = [string]$f.relPath
    $fileLeaves += (Split-Path -Leaf ($rel -replace '\\', '/'))
    $p = Join-Path $dir $rel
    if (-not (Test-Path -LiteralPath $p)) { Write-Log "vdd payload verify FAIL missing: $rel"; $bad++; continue }
    $len = (Get-Item -LiteralPath $p).Length
    $sha = Get-FileSha256 $p
    if ([int64]$len -ne [int64]$f.bytes -or $sha -ine [string]$f.sha256) { Write-Log "vdd payload verify FAIL mismatch: $rel bytes=$len expect=$($f.bytes) sha256=$sha expect=$($f.sha256)"; $bad++ }
    else { Write-Log "vdd payload verify ok: $rel bytes=$len sha256=$sha" }
  }
  foreach ($req in @('ZakoVDD.inf','ZakoVDD.dll','zakovdd.cat','ZakoVDD.cer')) {
    if ($fileLeaves -notcontains $req) { Write-Log "vdd payload verify FAIL: manifest payload '$payloadKey' missing required file $req"; $bad++ }
  }
  $lic = $manifest.license
  if (-not $lic) { Write-Log "vdd payload verify FAIL: manifest missing license block"; $bad++ }
  else {
    $lp = Join-Path $dir ([string]$lic.relPath)
    if (-not (Test-Path -LiteralPath $lp)) { Write-Log "vdd payload verify FAIL: license missing: $($lic.relPath)"; $bad++ }
    else {
      $llen = (Get-Item -LiteralPath $lp).Length; $lsha = Get-FileSha256 $lp
      $ltxt = [IO.File]::ReadAllText($lp)
      if ([int64]$llen -ne [int64]$lic.bytes -or $lsha -ine [string]$lic.sha256) { Write-Log "vdd payload verify FAIL license: $($lic.relPath) bytes=$llen sha256=$lsha"; $bad++ }
      elseif ($ltxt -notmatch 'MIT License' -or $ltxt -notmatch 'Copyright \(c\) 2024 Virtual Display') { Write-Log "vdd payload verify FAIL license: missing MIT License / Copyright (c) 2024 Virtual Display line"; $bad++ }
      else { Write-Log "vdd payload verify ok license: $($lic.relPath) bytes=$llen sha256=$lsha copyright='Copyright (c) 2024 Virtual Display'" }
    }
  }
  foreach ($t in @($manifest.tools)) {
    $tp = Join-Path $dir ([string]$t.relPath)
    if (-not (Test-Path -LiteralPath $tp)) { Write-Log "vdd payload verify FAIL tool missing: $($t.relPath)"; $bad++; continue }
    $tlen = (Get-Item -LiteralPath $tp).Length; $tsha = Get-FileSha256 $tp
    if ([int64]$tlen -ne [int64]$t.bytes -or $tsha -ine [string]$t.sha256) { Write-Log "vdd payload verify FAIL tool: $($t.relPath) bytes=$tlen sha256=$tsha"; $bad++ }
    else { Write-Log "vdd payload verify ok tool: $($t.relPath) bytes=$tlen sha256=$tsha" }
  }
  $forbid = @(Get-ChildItem -LiteralPath $dir -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(?i)^MttVDD|VddAssistant' })
  foreach ($ff in $forbid) { Write-Log "vdd payload verify FAIL: forbidden legacy file in resources\vdd: $($ff.FullName)"; $bad++ }
  $infPath = Join-Path $plDir 'ZakoVDD.inf'
  if (Test-Path -LiteralPath $infPath) {
    $infTxt = [IO.File]::ReadAllText($infPath)
    $m = [regex]::Match($infTxt, '(?im)^\s*DriverVer\s*=\s*[^,\r\n]*,\s*([^\r\n]+)')
    $infVer = if ($m.Success) { $m.Groups[1].Value.Trim() } else { '' }
    if ($infVer -ne [string]$pl.driverVersion) { Write-Log "vdd payload verify FAIL: INF DriverVer='$infVer' != manifest '$($pl.driverVersion)'"; $bad++ }
    else { Write-Log "vdd payload verify ok: INF DriverVer=$infVer Provider=$($pl.provider) HardwareId=$($manifest.hardwareId)" }
    if ($infTxt -notmatch '(?i)(Provider\s*=\s*"?ZakoTech|ManufacturerName\s*=\s*"?ZakoTech)') { Write-Log "vdd payload verify FAIL: INF Provider is not ZakoTech"; $bad++ }
  } else { Write-Log "vdd payload verify FAIL: $infPath missing"; $bad++ }
  if ($bad -gt 0) { return $null }
  return $manifest
}

function Install-Vdd {
  $buildRaw = ''
  try {
    $cv = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction Stop
    $buildRaw = [string]$cv.CurrentBuildNumber
    $dispVer = [string]$cv.DisplayVersion
    $prodName = [string]$cv.ProductName
  } catch { $dispVer = ''; $prodName = '' }
  $buildNum = 0
  if (-not [int]::TryParse($buildRaw, [ref]$buildNum)) {
    Write-Log "FATAL: cannot read Windows CurrentBuildNumber ('$buildRaw'); refusing to guess ZakoVDD payload"
    Write-Log "install ABORTED (exit 4): windows build unknown. log=$logFile"
    exit 4
  }
  if ($buildNum -ge 22000) { $payloadKey = 'win11'; $rule = 'CurrentBuildNumber >= 22000 -> Win11 payload ZakoVDD 0.18.2' }
  else { $payloadKey = 'win10'; $rule = 'CurrentBuildNumber <= 19045 (< 22000) -> Win10 payload ZakoVDD 0.15.10' }
  Write-Log "0.7-B system detect: product='$prodName' displayVersion='$dispVer' build=$buildNum rule='$rule' payload=$payloadKey"

  # 载荷 / 许可 / 工具逐文件校验（任何不符：不改系统任何东西，exit 4）
  $vddManifest = Test-VddPayloadAndLicense $vddManifestPath $vddPayload $payloadKey
  if (-not $vddManifest) {
    Write-Log "install ABORTED (exit 4): bundled VDD payload verification failed; nothing was changed. log=$logFile"
    exit 4
  }
  $pl = $vddManifest.payloads.$payloadKey
  $plDir = Join-Path $vddPayload ([string]$pl.dir)
  $infPath = Join-Path $plDir 'ZakoVDD.inf'
  $cerPath = Join-Path $plDir 'ZakoVDD.cer'
  $settingsSrc = Join-Path $plDir 'vdd_settings.xml'
  $expectedVersion = [string]$pl.driverVersion
  $expectedThumb = [string]$vddManifest.certSha1
  $nefconExe = ''
  foreach ($t in @($vddManifest.tools)) { if ($t.relPath -match '(?i)nefconw\.exe$') { $nefconExe = Join-Path $vddPayload ([string]$t.relPath) } }
  if (-not $nefconExe -or -not (Test-Path -LiteralPath $nefconExe)) { Write-Log "FATAL: nefconw.exe missing in vdd payload"; Write-Log "install ABORTED (exit 4). log=$logFile"; exit 4 }
  try { $cerThumb = (New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($cerPath)).Thumbprint.ToUpper() } catch { Write-Log "FATAL: cannot read ZakoVDD.cer: $($_.Exception.Message)"; exit 4 }
  if ($cerThumb -ne $expectedThumb.ToUpper()) { Write-Log "FATAL: ZakoVDD.cer thumbprint=$cerThumb != manifest $expectedThumb"; Write-Log "install ABORTED (exit 4). log=$logFile"; exit 4 }
  Write-Log "0.7-B payload selected: key=$payloadKey dir=$($pl.dir) DriverVer=$expectedVersion certThumb=$cerThumb nefcon=$nefconExe"

  $cfgDir = Join-Path $InstallDir 'config'
  $rec = Read-VddRecord
  if ($rec.Count -gt 0) {
    $rsrc = [string]$rec['Source']; $rstage = [string]$rec['Stage']; $rdriver = [string]$rec['Driver']; $rinf = [string]$rec['InfName']
    Write-Log "vdd: existing record: schema=$($rec['Schema']) stage=$rstage source=$rsrc driver=$rdriver infName=$rinf device=$($rec['DeviceInstanceId']) published=$($rec['PublishedName']) version=$($rec['DriverVersion'])"
  } else { Write-Log "vdd: no existing record" }

  # 旧记录分类
  $legacyMttOurs = $false
  $oursZako = $false
  $externalOrUnknown = $false
  if ($rec.Count -eq 0) { }
  elseif (([string]$rec['Source']) -ieq 'ours' -and ([string]$rec['Driver']) -ieq 'ZakoVDD') { $oursZako = $true }
  elseif (([string]$rec['Source']) -ieq 'external' -or ([string]$rec['Stage']) -ieq 'external') { $externalOrUnknown = $true }
  elseif (Test-OldMttRecordProvablyOurs $rec) { $legacyMttOurs = $true }
  else { $externalOrUnknown = $true }

  # 0.7-F-R：读 customInit 在旧卸载器运行前捕获的旧 VDD 记录快照。
  # 真实 NSIS 升级时旧卸载器已清掉 HKLM 记录/设备/驱动包，只有快照还能证明旧 MTT 是本程序装的。
  # 仅当当前 HKLM 记录为空且快照 LegacyMttOurs=true（且静态字段仍是旧 MTT ours）才采用；
  # 当前记录是 ours ZakoVDD / external / unknown / 活着的旧 MTT ours 时一律忽略快照，绝不覆盖。
  $upgradeSnapshotPresent = Test-Path -LiteralPath $upgradeSnapshotPath
  $snapLegacyMttOurs = $false
  $snapRecord = @{}
  $capturedOldRec = $null
  if ($upgradeSnapshotPresent) {
    try {
      $snapRaw = [IO.File]::ReadAllText($upgradeSnapshotPath, [Text.Encoding]::UTF8)
      $snap = $snapRaw | ConvertFrom-Json
      $snapLegacyMttOurs = (([string]$snap.LegacyMttOurs) -ieq 'true')
      $snapAt = ''; $snapReason = ''; $snapBy = ''
      try { $snapAt = [string]$snap.CapturedAt } catch { }
      try { $snapReason = [string]$snap.Reason } catch { }
      try { $snapBy = [string]$snap.CapturedBy } catch { }
      if ($snap -and $snap.Record) {
        foreach ($p in $snap.Record.PSObject.Properties) { $snapRecord[$p.Name] = $p.Value }
      }
      Write-Log "0.7-F-R upgrade snapshot: path=$upgradeSnapshotPath present=True legacyMttOurs=$snapLegacyMttOurs reason='$snapReason' capturedAt='$snapAt' capturedBy='$snapBy' recordFields=$($snapRecord.Count)"
      if ($snapRecord.Count -gt 0) {
        Write-Log ("0.7-F-R upgrade snapshot record: " + (($snapRecord.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; '))
      }
    } catch {
      Write-Log "0.7-F-R upgrade snapshot: unreadable/corrupt json at $upgradeSnapshotPath -> ignored: $($_.Exception.Message)"
      $snapLegacyMttOurs = $false
      $snapRecord = @{}
    }
  } else {
    Write-Log "0.7-F-R upgrade snapshot: path=$upgradeSnapshotPath present=False"
  }
  if ($snapLegacyMttOurs -and $snapRecord.Count -gt 0) {
    $snapInf = [string]$snapRecord['InfName']; $snapSrc = [string]$snapRecord['Source']; $snapStage = [string]$snapRecord['Stage']
    if ($snapInf -ine 'MttVDD.inf' -or ($snapSrc -ieq 'external') -or ($snapStage -ieq 'external')) {
      Write-Log "0.7-F-R upgrade snapshot: ignored (snapshot record static criteria not legacy MTT ours: inf='$snapInf' source='$snapSrc' stage='$snapStage')"
    } elseif ($rec.Count -eq 0) {
      $capturedOldRec = $snapRecord
      Write-Log "0.7-F-R upgrade snapshot: accepted as captured legacy MTT record (current HKLM record absent; snapshot validated in customInit before old uninstaller; inf='$snapInf' device='$($snapRecord['DeviceInstanceId'])' published='$($snapRecord['PublishedName'])' version='$($snapRecord['DriverVersion'])')"
    } elseif ($oursZako) {
      Write-Log "0.7-F-R upgrade snapshot: ignored (current record is ours ZakoVDD; snapshot will not override or overwrite)"
    } elseif ($legacyMttOurs) {
      Write-Log "0.7-F-R upgrade snapshot: ignored (current record is legacy MTT ours; migrating from live record only, no duplicate)"
    } else {
      Write-Log "0.7-F-R upgrade snapshot: ignored (current record is external/unknown; snapshot will not override)"
    }
  } elseif ($upgradeSnapshotPresent) {
    Write-Log "0.7-F-R upgrade snapshot: ignored (LegacyMttOurs != true or empty record); no migration from snapshot"
  }
  if (-not $capturedOldRec -and $upgradeSnapshotPresent) {
    try { Remove-Item -LiteralPath $upgradeSnapshotPath -Force -ErrorAction Stop; Write-Log "0.7-F-R upgrade snapshot: removed (not used) path=$upgradeSnapshotPath" }
    catch { Write-Log "WARN: 0.7-F-R upgrade snapshot remove failed: $($_.Exception.Message)" }
  }

  $bakDir = Join-Path $InstallDir ('backup\vdd-migration-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  New-Item -ItemType Directory -Force -Path $bakDir | Out-Null
  try { & $regExe export "HKLM\$vddRecordKey" (Join-Path $bakDir 'vdd-record-before.reg') /y | Out-Null; Write-Log "vdd: record backup export rc=$LASTEXITCODE -> $bakDir\vdd-record-before.reg" } catch { Write-Log "WARN: backup reg export failed: $($_.Exception.Message)" }
  try { ($rec | ConvertTo-Json -Depth 4) | Out-File -LiteralPath (Join-Path $bakDir 'vdd-record-before.json') -Encoding UTF8 } catch { }
  $confPath = Join-Path $cfgDir 'sunshine.conf'
  if (Test-Path -LiteralPath $confPath) { try { Copy-Item -LiteralPath $confPath -Destination (Join-Path $bakDir 'sunshine.conf') -Force; Write-Log "0.7-B backup: sunshine.conf copied to $bakDir" } catch { Write-Log "WARN: backup sunshine.conf failed: $($_.Exception.Message)" } }
  if (Test-Path -LiteralPath $vddSettingsDir) { try { Copy-Item -LiteralPath $vddSettingsDir -Destination (Join-Path $bakDir 'VirtualDisplayDriver') -Recurse -Force -ErrorAction Stop; Write-Log "0.7-B backup: old settings dir copied to $bakDir\VirtualDisplayDriver" } catch { Write-Log "WARN: backup old settings dir failed: $($_.Exception.Message)" } }
  if ($upgradeSnapshotPresent -and (Test-Path -LiteralPath $upgradeSnapshotPath)) {
    try { Copy-Item -LiteralPath $upgradeSnapshotPath -Destination (Join-Path $bakDir 'upgrade-vdd-snapshot.json') -Force; Write-Log "0.7-F-R backup: upgrade snapshot copied to $bakDir\upgrade-vdd-snapshot.json" } catch { Write-Log "WARN: 0.7-F-R backup upgrade snapshot failed: $($_.Exception.Message)" }
  }

  if ($externalOrUnknown) {
    $src = [string]$rec['Source']
    Write-Log "vdd: existing record is external/unknown (source='$src' stage='$($rec['Stage'])' inf='$($rec['InfName'])' driver='$($rec['Driver'])'): conservative, keep record/device/driver/certs/settings untouched, will NOT write ours"
    return
  }

  if ($legacyMttOurs) {
    Write-Log "vdd: existing record is provably-old-MTT installed by this program -> backup + migrate"
    Invoke-LegacyConfigMigration $rec $bakDir
    Remove-LegacyMtt $rec $bakDir
    Remove-VddRecord
    $rec = @{}
  }

  if ($capturedOldRec) {
    Write-Log "0.7-F-R captured legacy record: current HKLM record absent, running legacy migration from customInit snapshot record"
    Write-Log ("0.7-F-R captured legacy record fields: " + (($capturedOldRec.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; '))
    Write-Log "0.7-F-R captured legacy record: backup dir=$bakDir (full sunshine.conf backup + sunshine.conf.before-output-migration)"
    Invoke-LegacyConfigMigration $capturedOldRec $bakDir
    Remove-LegacyMtt $capturedOldRec $bakDir
    $rec = @{}
    if (Test-Path -LiteralPath $upgradeSnapshotPath) {
      try { Remove-Item -LiteralPath $upgradeSnapshotPath -Force -ErrorAction Stop; Write-Log "0.7-F-R upgrade snapshot: removed after consumption path=$upgradeSnapshotPath" }
      catch { Write-Log "WARN: 0.7-F-R upgrade snapshot remove after consumption failed: $($_.Exception.Message)" }
    }
  }

  if ($oursZako) {
    $curDev = [string]$rec['DeviceInstanceId']
    $curVer = [string]$rec['DriverVersion']
    Write-Log "vdd: existing record is ours ZakoVDD (device=$curDev version=$curVer chosen=$expectedVersion)"
    if ($curVer -ne $expectedVersion) {
      Write-Log "vdd: ours ZakoVDD version '$curVer' != chosen payload '$expectedVersion' -> remove our recorded artifacts then reinstall"
      $recPub = [string]$rec['PublishedName']
      if (-not $recPub -and $curDev) { $dInf = Get-DeviceInfName $curDev; if ($dInf -and (Test-InfBelongsTo $dInf 'ZakoVDD')) { $recPub = $dInf; Write-Log "vdd: ours PublishedName missing, derived from device: $recPub" } }
      $recCertsOurs = @($rec['AddedRootCertThumbs'] | Where-Object { $_ })
      foreach ($child in @($rec['MonitorInstanceIds'] | Where-Object { $_ })) {
        if (@(Get-PnpDevice -InstanceId $child -ErrorAction SilentlyContinue).Count -gt 0) { & $pnputilExe /remove-device $child 2>&1 | ForEach-Object { Write-Log "vdd: ours remove-device($child): $_" } }
      }
      if ($curDev) {
        $ent = Get-DeviceByInstance $curDev
        if ($ent -and (@($ent.HardwareID) | Where-Object { $_ -ieq $VddHwid }).Count -gt 0) {
          & $pnputilExe /remove-device $curDev 2>&1 | ForEach-Object { Write-Log "vdd: ours remove-device($curDev): $_" }
          Write-Log "vdd: ours remove-device($curDev) rc=$LASTEXITCODE"
          $sw = [Diagnostics.Stopwatch]::StartNew(); while ((Get-DeviceByInstance $curDev) -and $sw.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 300 }
        } elseif ($ent) { Write-Log "vdd: ours recorded device hwid mismatch, left untouched" }
      }
      if ($recPub -and (Test-InfBelongsTo $recPub 'ZakoVDD')) { & $pnputilExe /delete-driver $recPub /uninstall /force 2>&1 | ForEach-Object { Write-Log "vdd: ours delete-driver($recPub): $_" }; Write-Log "vdd: ours delete-driver rc=$LASTEXITCODE" }
      foreach ($tp in $recCertsOurs) { $r = Remove-RootCert $tp; Write-Log "vdd: ours root cert remove [$tp] removed=$r" }
      if (([string]$rec['SettingsCreated']) -eq '1') {
        $sd = [string]$rec['SettingsDir']; if (-not $sd) { $sd = $cfgDir }
        $sf = Join-Path $sd 'vdd_settings.xml'
        if (Test-Path -LiteralPath $sf) { Remove-Item -LiteralPath $sf -Force -ErrorAction SilentlyContinue; Write-Log "vdd: ours settings file removed: $sf" }
      }
      if (([string]$rec['VddPathAdded']) -eq '1') {
        $zd = [string]$rec['SettingsDir']; if (-not $zd) { $zd = $cfgDir }
        try {
          $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
          $zk = $base.OpenSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $true)
          if ($zk) { if ([string]$zk.GetValue('VDDPATH', '') -ieq $zd) { $zk.DeleteValue('VDDPATH', $false); Write-Log "vdd: ours VDDPATH value removed" }; $zk.Close() }
          if (([string]$rec['ZakoTechExisted']) -eq '0') { try { $base.DeleteSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $false) } catch { }; try { $base.DeleteSubKey('SOFTWARE\ZakoTech', $false) } catch { } }
          $base.Close()
        } catch { Write-Log "WARN: ours VDDPATH rollback failed: $($_.Exception.Message)" }
      }
      Remove-VddRecord
      $rec = @{}
      $oursZako = $false
    }
  }

  if ($oursZako) {
    # 同一载荷、已是 ours：幂等保留，但补齐缺失字段并核对设备健康
    $curDev = [string]$rec['DeviceInstanceId']
    $devs = @(Get-HwidDevices $VddHwid)
    $healthy = $false
    foreach ($d in $devs) { if ($d.InstanceId -ieq $curDev -and $d.Status -eq 'OK' -and $d.ProblemCode -eq 0 -and $d.DriverVersion -eq $expectedVersion) { $healthy = $true } }
    $required = @('Schema','Stage','Source','Driver','HardwareId','InfName','DriverVersion','DeviceInstanceId','InstalledAt','InstalledBy')
    $missing = @($required | Where-Object { -not $rec.ContainsKey($_) -or -not ([string]$rec[$_]) })
    if ($healthy -and $missing.Count -eq 0 -and (Test-Path -LiteralPath (Join-Path $cfgDir 'vdd_settings.xml'))) {
      Write-Log "vdd: ours ZakoVDD $expectedVersion already installed and healthy (device=$curDev); keep as-is"
      return
    }
    Write-Log "vdd: ours ZakoVDD record incomplete/not healthy (healthy=$healthy missing=$($missing -join ',')); rebuilding own installation"
    # 清掉本程序这一份（按记录）后重新安装
    $recPub = [string]$rec['PublishedName']
    if (-not $recPub -and $curDev) { $dInf = Get-DeviceInfName $curDev; if ($dInf -and (Test-InfBelongsTo $dInf 'ZakoVDD')) { $recPub = $dInf; Write-Log "vdd: ours PublishedName missing, derived from device: $recPub" } }
    $recCertsOurs = @($rec['AddedRootCertThumbs'] | Where-Object { $_ })
    if ($curDev) {
      $ent = Get-DeviceByInstance $curDev
      if ($ent -and (@($ent.HardwareID) | Where-Object { $_ -ieq $VddHwid }).Count -gt 0) { & $pnputilExe /remove-device $curDev 2>&1 | Out-Null; $sw = [Diagnostics.Stopwatch]::StartNew(); while ((Get-DeviceByInstance $curDev) -and $sw.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 300 } }
    }
    if ($recPub -and (Test-InfBelongsTo $recPub 'ZakoVDD')) { & $pnputilExe /delete-driver $recPub /uninstall /force 2>&1 | Out-Null }
    foreach ($tp in $recCertsOurs) { Remove-RootCert $tp | Out-Null }
    if (([string]$rec['SettingsCreated']) -eq '1') { $sd = [string]$rec['SettingsDir']; if (-not $sd) { $sd = $cfgDir }; $sf = Join-Path $sd 'vdd_settings.xml'; if (Test-Path -LiteralPath $sf) { Remove-Item -LiteralPath $sf -Force -ErrorAction SilentlyContinue } }
    if (([string]$rec['VddPathAdded']) -eq '1') {
      $zd = [string]$rec['SettingsDir']; if (-not $zd) { $zd = $cfgDir }
      try {
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
        $zk = $base.OpenSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $true)
        if ($zk) { if ([string]$zk.GetValue('VDDPATH', '') -ieq $zd) { $zk.DeleteValue('VDDPATH', $false) }; $zk.Close() }
        if (([string]$rec['ZakoTechExisted']) -eq '0') { try { $base.DeleteSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $false) } catch { }; try { $base.DeleteSubKey('SOFTWARE\ZakoTech', $false) } catch { } }
        $base.Close()
      } catch { Write-Log "WARN: ours VDDPATH rollback failed: $($_.Exception.Message)" }
    }
    Remove-VddRecord
    $rec = @{}
    $oursZako = $false
  }

  # 到这里 = 无本程序记录、无旧 MTT ours；检查机器上是否已有 ZakoVDD 设备（外部同款）
  $preZako = @(Get-HwidDevices $VddHwid)
  if ($preZako.Count -gt 0) {
    $first = $preZako[0]
    Write-Log "vdd: found pre-existing $($preZako.Count) Root\ZakoVDD device(s) without our record (first=$($first.InstanceId) ver=$($first.DriverVersion) status=$($first.Status)): conservative external handling"
    Write-Log "vdd: external pre-existing ZakoVDD is NOT modified/deleted; certificates/VDDPATH/settings untouched; writing Source=external record (never ours)"
    $extVals = @{
      Schema = '1'; Stage = 'external'; Source = 'external'; Driver = 'ZakoVDD'; HardwareId = $VddHwid
      DeviceInstanceId = [string]$first.InstanceId
      InstalledAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
      InstalledBy = 'SunMoonLink installer (0.7-B external pre-existing detection)'
    }
    if (([string]$rec['Source']) -ieq 'external') {
      Write-Log "vdd: existing external record kept as-is (not rewritten)"
    } else {
      [void](Set-VddRecordAtomic $extVals)
    }
    return
  }

  # ---------- 全新安装 / 重装 ZakoVDD ----------
  $settingsPath = Join-Path $cfgDir 'vdd_settings.xml'
  $settingsExisted = Test-Path -LiteralPath $settingsPath
  $rootHad = Test-StoreRootThumb $cerThumb
  $tpHad = Test-StoreCert 'TrustedPublisher' $cerThumb
  Write-Log "0.7-B pre-install snapshot: cert=$cerThumb RootHad=$rootHad TrustedPublisherHad=$tpHad settingsXmlExisted=$settingsExisted settingsDir='$cfgDir'"
  $vddPathPrev = $null; $vddPathExisted = $false; $zakoTechExisted = $false
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $zkRoot = $base.OpenSubKey('SOFTWARE\ZakoTech', $false)
    if ($zkRoot) { $zakoTechExisted = $true; $zkRoot.Close() }
    $zk = $base.OpenSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $false)
    if ($zk) { $vddPathPrev = $zk.GetValue('VDDPATH', $null); if ($null -ne $vddPathPrev) { $vddPathExisted = $true } ; $zk.Close() }
    $base.Close()
  } catch { Write-Log "WARN: snapshot ZakoTech registry failed: $($_.Exception.Message)" }
  Write-Log "0.7-B pre-install snapshot: ZakoTechExisted=$zakoTechExisted VDDPATHExisted=$vddPathExisted VDDPATHPrev='$($vddPathPrev)'"
  $screensBefore = Get-ScreenCount
  Write-Log "0.7-B pre-install snapshot: desktop screens=$screensBefore"
  $prePkgs = @(Get-StorePackages $VddInfName $VddProvider)
  Write-Log ("0.7-B pre-install snapshot: existing ZakoVDD store packages=" + (($prePkgs | ForEach-Object { "$($_.PublishedName)[$($_.Version)]" }) -join ','))
  $preZakoInstances = @($preZako | ForEach-Object { $_.InstanceId })

  $addedCert = $false; $pkgAdded = $false; $pubName = ''; $deviceCreated = $false; $deviceInst = ''
  $settingsCreated = '0'; $vddPathSet = $false
  $journal = [ordered]@{
    card = '0.7-B'; payloadKey = $payloadKey; driverVersion = $expectedVersion; certThumb = $cerThumb
    rootHad = $rootHad; trustedPublisherHad = $tpHad; settingsExisted = $settingsExisted; vddPathPrev = [string]$vddPathPrev
    vddPathExisted = $vddPathExisted; zakoTechExisted = $zakoTechExisted; screensBefore = $screensBefore; backupDir = $bakDir
  }
  try {
    # 1) 证书（只缺才导）
    if (-not $rootHad) {
      $addedThumb = Add-RootCert $cerPath
      $addedCert = $true
      Write-Log "vdd: root cert added: [$addedThumb] ($($cerThumb))"
    } else { Write-Log "vdd: root cert [$cerThumb] already present before install -> not added, not recorded for removal" }
    if (-not (Test-StoreRootThumb $cerThumb)) { throw "root cert $cerThumb still missing after import" }

    # 2) 配置目录 vdd_settings.xml（只在缺失时创建并记录）
    if (-not $settingsExisted) {
      New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
      Copy-Item -LiteralPath $settingsSrc -Destination $settingsPath -Force
      $settingsCreated = '1'
      Write-Log "vdd: vdd_settings.xml created from payload: $settingsPath"
    } else { Write-Log "vdd: vdd_settings.xml already existed, kept untouched: $settingsPath" }

    # 3) VDDPATH（只在缺/不是本安装目录时补，记录是否由我们写入）
    if (-not ($vddPathExisted -and ([string]$vddPathPrev) -ieq $cfgDir)) {
      $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
      $zk = $base.CreateSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter')
      $zk.SetValue('VDDPATH', $cfgDir, [Microsoft.Win32.RegistryValueKind]::String)
      $zk.Close(); $base.Close()
      $vddPathSet = $true
      Write-Log "vdd: VDDPATH set to '$cfgDir' (previous='$vddPathPrev')"
    } else { Write-Log "vdd: VDDPATH already '$cfgDir', kept" }

    # 4) pnputil 装驱动包
    Write-Log "vdd: pnputil /add-driver $infPath"
    & $pnputilExe /add-driver $infPath 2>&1 | ForEach-Object { Write-Log "vdd: pnputil add: $_" }
    $addRc = $LASTEXITCODE
    Write-Log "vdd: pnputil /add-driver rc=$addRc"
    if ($addRc -notin @(0, 3010)) { throw "pnputil /add-driver failed rc=$addRc" }
    if ($addRc -eq 3010) { Write-Log "vdd: pnputil reported 3010 (reboot required signal); continuing to verify device readiness" }
    $allPkgs = @(Get-StorePackages $VddInfName $VddProvider)
    $verPkgs = @($allPkgs | Where-Object { ([string]$_.Version) -like "*$expectedVersion*" })
    foreach ($p in $allPkgs) { Write-Log "vdd: store package after add: $($p.PublishedName) orig=$($p.OriginalName) provider=$($p.Provider) version=$($p.Version)" }
    if ($verPkgs.Count -eq 0) { throw "no ZakoVDD store package with version $expectedVersion found after add-driver" }
    $preNames = @($prePkgs | ForEach-Object { [string]$_.PublishedName })
    $newPkgs = @($verPkgs | Where-Object { $preNames -notcontains [string]$_.PublishedName })
    if ($newPkgs.Count -gt 0) {
      $chosen = $newPkgs | Sort-Object { Get-OemNumber $_.PublishedName } -Descending | Select-Object -First 1
      $pkgAdded = $true
    } else {
      $chosen = $verPkgs | Sort-Object { Get-OemNumber $_.PublishedName } -Descending | Select-Object -First 1
      $pkgAdded = $false
      Write-Log "vdd: matching package already existed in store before add-driver: $($chosen.PublishedName) (will not delete on rollback)"
    }
    $pubName = [string]$chosen.PublishedName
    if (-not $pubName -or -not (Test-Path -LiteralPath (Join-Path $env:SystemRoot "INF\$pubName"))) { throw "published INF not found: $pubName" }
    Write-Log "vdd: package published as $pubName version=$($chosen.Version) createdByUs=$pkgAdded"

    # 5) 建 Root\ZakoVDD 设备节点 + 绑驱动（不禁用、不预创建常驻屏）
    $rc = Invoke-Nefcon $nefconExe @('--create-device-node', '--hardware-id', $VddHwid, '--service-name', $VddServiceName, '--class-name', 'Display', '--class-guid', $VddClassGuid)
    if ($rc -ne 0) { throw "nefcon --create-device-node failed rc=$rc" }
    $afterCreate = @(Get-HwidDevices $VddHwid)
    $newDevs = @($afterCreate | Where-Object { $preZakoInstances -notcontains $_.InstanceId })
    if ($newDevs.Count -ne 1) { throw "expected exactly 1 new Root\ZakoVDD device node after create, got $($newDevs.Count) (total=$($afterCreate.Count))" }
    $deviceInst = [string]$newDevs[0].InstanceId
    $deviceCreated = $true
    Write-Log "vdd: device node created: $deviceInst"
    $rc = Invoke-Nefcon $nefconExe @('--install-driver', '--inf-path', $infPath)
    if ($rc -notin @(0, 3010)) { throw "nefcon --install-driver failed rc=$rc" }
    if ($rc -eq 3010) { Write-Log "vdd: nefcon reported 3010 (reboot signal)" }

    # 6) 等待设备健康且版本匹配
    $ready = $false; $lastDev = $null
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.Elapsed.TotalSeconds -lt 90) {
      $devs = @(Get-HwidDevices $VddHwid)
      $me = @($devs | Where-Object { $_.InstanceId -ieq $deviceInst })
      if ($me.Count -eq 1) {
        $lastDev = $me[0]
        if ($lastDev.Status -eq 'OK' -and $lastDev.ProblemCode -eq 0 -and [string]$lastDev.DriverVersion -eq $expectedVersion) { $ready = $true; break }
      }
      Start-Sleep -Milliseconds 500
    }
    $finalDevs = @(Get-HwidDevices $VddHwid)
    if ($finalDevs.Count -ne 1) { throw "unexpected Root\ZakoVDD device count after install: $($finalDevs.Count)" }
    if (-not $ready) { throw "device $deviceInst not ready with version $expectedVersion (status=$($lastDev.Status) problem=$($lastDev.ProblemCode) version=$($lastDev.DriverVersion))" }
    $finalDev = $finalDevs[0]
    $finalPub = $pubName
    $screensAfter = Get-ScreenCount
    Write-Log "0.7-B post-install: device=$($finalDev.InstanceId) status=$($finalDev.Status) problem=$($finalDev.ProblemCode) version=$($finalDev.DriverVersion) package=$finalPub screensBefore=$screensBefore screensAfter=$screensAfter"
    if ($screensBefore -ge 0 -and $screensAfter -ge 0 -and $screensAfter -ne $screensBefore) {
      Write-Log "WARN: desktop screen count changed during VDD install: $screensBefore -> $screensAfter"
    } else { Write-Log "0.7-B post-install: desktop screen count unchanged ($screensAfter)" }

    # 7) 成功安装后原子写入记录
    $recVals = @{
      Schema = '1'; Stage = 'installed'; Source = 'ours'; Driver = 'ZakoVDD'
      HardwareId = $VddHwid; InfName = $VddInfName; DriverVersion = [string]$finalDev.DriverVersion
      DeviceInstanceId = [string]$finalDev.InstanceId
      InstalledAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
      InstalledBy = 'SunMoonLink installer 0.7.0-beta.2 (0.7-F-R)'
      PublishedName = [string]$finalPub
      SettingsDir = $cfgDir; SettingsCreated = [string]$settingsCreated
      VddPathAdded = $(if ($vddPathSet) { '1' } else { '0' })
      ZakoTechExisted = $(if ($zakoTechExisted) { '1' } else { '0' })
      PayloadKey = $payloadKey; PayloadVersion = $expectedVersion
    }
    if ($addedCert) { $recVals['AddedRootCertThumbs'] = [string[]]@($cerThumb) }
    $ok = Set-VddRecordAtomic $recVals
    if (-not $ok) { throw "failed to write HKLM\$vddRecordKey" }
    $journal['result'] = 'installed'; $journal['deviceInstanceId'] = $finalDev.InstanceId; $journal['publishedName'] = $finalPub
    $journal['addedRootCertThumbs'] = @($(if ($addedCert) { $cerThumb })); $journal['settingsCreated'] = $settingsCreated; $journal['vddPathAdded'] = $(if ($vddPathSet) { '1' } else { '0' })
    $journal['screensAfter'] = $screensAfter
    try { ($journal | ConvertTo-Json -Depth 5) | Out-File -LiteralPath (Join-Path $bakDir 'vdd-install-journal.json') -Encoding UTF8 } catch { }
    Write-Log "vdd: ZakoVDD $expectedVersion install completed (payload=$payloadKey device=$($finalDev.InstanceId) package=$finalPub addedRootCert=$addedCert settingsCreated=$settingsCreated vddPathAdded=$vddPathSet)"
    Write-Log "0.7-B post-install record: $(($recVals.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '; ')"
  } catch {
    $err = $_.Exception.Message
    Write-Log "ERROR: vdd install failed: $err"
    Write-Log "vdd: rolling back this install attempt..."
    if ($deviceCreated -and $deviceInst) {
      $ent = Get-DeviceByInstance $deviceInst
      if ($ent -and (@($ent.HardwareID) | Where-Object { $_ -ieq $VddHwid }).Count -gt 0) {
        & $pnputilExe /remove-device $deviceInst 2>&1 | ForEach-Object { Write-Log "vdd: rollback remove-device($deviceInst): $_" }
        Write-Log "vdd: rollback remove-device($deviceInst) rc=$LASTEXITCODE"
        $sw2 = [Diagnostics.Stopwatch]::StartNew(); while ((Get-DeviceByInstance $deviceInst) -and $sw2.Elapsed.TotalSeconds -lt 8) { Start-Sleep -Milliseconds 300 }
      }
    }
    if ($pkgAdded -and $pubName) {
      & $pnputilExe /delete-driver $pubName /uninstall /force 2>&1 | ForEach-Object { Write-Log "vdd: rollback delete-driver($pubName): $_" }
      Write-Log "vdd: rollback delete-driver($pubName) rc=$LASTEXITCODE"
    }
    if ($addedCert) { $r = Remove-RootCert $cerThumb; Write-Log "vdd: rollback root cert [$cerThumb] removed=$r" }
    if ($settingsCreated -eq '1' -and (Test-Path -LiteralPath $settingsPath)) { Remove-Item -LiteralPath $settingsPath -Force -ErrorAction SilentlyContinue; Write-Log "vdd: rollback removed created vdd_settings.xml" }
    if ($vddPathSet) {
      try {
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
        $zk = $base.OpenSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $true)
        if ($zk) { if ([string]$zk.GetValue('VDDPATH', '') -ieq $cfgDir) { $zk.DeleteValue('VDDPATH', $false); Write-Log "vdd: rollback VDDPATH removed" }; $zk.Close() }
        if (-not $zakoTechExisted) { try { $base.DeleteSubKey('SOFTWARE\ZakoTech\ZakoDisplayAdapter', $false) } catch { }; try { $base.DeleteSubKey('SOFTWARE\ZakoTech', $false) } catch { } }
        $base.Close()
      } catch { Write-Log "WARN: rollback VDDPATH failed: $($_.Exception.Message)" }
    }
    Write-Log "install ABORTED (exit 4): vdd install failed and rolled back; service/firewall untouched. log=$logFile"
    exit 4
  }
}

Install-Vdd

# ---------- 0.7-B B5：VddAssistant 退场（旧版本残留清理，不再安装） ----------
function Remove-LegacyVddAssistant {
  Write-Log "0.7-B VddAssistant retirement: no new assistant will be installed; cleaning legacy residue"
  $svc = Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue
  if ($svc) {
    Write-Log "0.7-B assistant legacy service found: status=$($svc.Status) startType=$($svc.StartType)"
    if ($svc.Status -ne 'Stopped') { & $scExe stop SMLVddAssistant | Out-Null; Write-Log "0.7-B assistant sc stop rc=$LASTEXITCODE" }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ((Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue) -and $sw.Elapsed.TotalSeconds -lt 15) { Start-Sleep -Milliseconds 300 }
    & $scExe delete SMLVddAssistant | Out-Null
    Write-Log "0.7-B assistant sc delete rc=$LASTEXITCODE"
    $sw2 = [Diagnostics.Stopwatch]::StartNew()
    while ((Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue) -and $sw2.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 300 }
    Write-Log "0.7-B assistant legacy service after cleanup: present=$([bool](Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue))"
  } else { Write-Log "0.7-B assistant legacy service: absent" }
  foreach ($p in @('C:\ProgramData\SunMoonLink\VddAssistant', (Join-Path $InstallDir 'tools\vdd-assistant'), (Join-Path $InstallDir 'resources\vdd-assistant'))) {
    if (Test-Path -LiteralPath $p) {
      try { Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop; Write-Log "0.7-B assistant legacy residue removed: $p" }
      catch { Write-Log "WARN: 0.7-B assistant legacy residue remove failed $p : $($_.Exception.Message)" }
    } else { Write-Log "0.7-B assistant legacy residue absent: $p" }
  }
}
Remove-LegacyVddAssistant

# 清旧版（0.9.x 试装等）残留的僵尸开机自启项：Run 值指向的 exe 已不存在就删掉。
# 安装器在应用首次启动前跑这里，先把死链清掉；随后应用 setLoginItemSettings 会写入有效新值。
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
function Get-RunTarget([string]$raw) {
  $t = ([string]$raw).Trim()
  if (-not $t) { return '' }
  if ($t.StartsWith('"')) { return ($t -replace '^"([^"]+)".*$', '$1') }
  return ($t -split '\s+')[0]
}
try {
  $runProps = Get-ItemProperty -LiteralPath $runKey -ErrorAction Stop
  $currentExe = Join-Path $InstallDir 'SunMoonLink.exe'
  # 1a) 新方案键名 electron.app.SunMoonLink（Electron 45 写入）：目标丢失才算残留，正常保留
  $newVal = $runProps.'electron.app.SunMoonLink'
  if ($newVal) {
    $target = Get-RunTarget ([string]$newVal)
    if ($target -and -not (Test-Path -LiteralPath $target)) {
      Remove-ItemProperty -LiteralPath $runKey -Name 'electron.app.SunMoonLink' -ErrorAction SilentlyContinue
      Write-Log "removed stale Run value [electron.app.SunMoonLink] -> $newVal"
    } else {
      Write-Log "keep Run value [electron.app.SunMoonLink] -> $newVal"
    }
  }
  # 1b) 旧方案裸键名 SunMoonLink（0.9.x / 0.1.1）：
  #     指向已删 exe = 僵尸项，删；指向本次安装目录的有效旧键 = 被 electron.app 键取代，也删，避免重复自启。
  $oldVal = $runProps.'SunMoonLink'
  if ($oldVal) {
    $raw = [string]$oldVal
    $target = Get-RunTarget $raw
    $isZombie = [bool]($target -and -not (Test-Path -LiteralPath $target))
    $isCurrent = [bool]($target -and ($target -ieq $currentExe))
    if ($isZombie) {
      Remove-ItemProperty -LiteralPath $runKey -Name 'SunMoonLink' -ErrorAction SilentlyContinue
      Write-Log "removed zombie Run value [SunMoonLink] -> $raw"
    } elseif ($isCurrent) {
      Remove-ItemProperty -LiteralPath $runKey -Name 'SunMoonLink' -ErrorAction SilentlyContinue
      Write-Log "removed legacy Run value [SunMoonLink] -> $raw (superseded by electron.app.SunMoonLink)"
    } else {
      Write-Log "keep Run value [SunMoonLink] -> $raw (not a dead link or current install)"
    }
  }
  # 2) 兜底：其它键名但数据引用了已删除的 SunMoonLink.exe（防旧键名/大小写差异漏清）
  foreach ($p in $runProps.PSObject.Properties) {
    if ($p.Name -like 'PS*' -or $p.Name -in @('electron.app.SunMoonLink', 'SunMoonLink')) { continue }
    $v = [string]$p.Value
    if ($v -match 'SunMoonLink\.exe') {
      $target = Get-RunTarget $v
      if ($target -and -not (Test-Path -LiteralPath $target)) {
        Remove-ItemProperty -LiteralPath $runKey -Name $p.Name -ErrorAction SilentlyContinue
        Write-Log "removed zombie Run value [$($p.Name)] -> $v"
      }
    }
  }
} catch {
  Write-Log "WARN: read Run key failed: $($_.Exception.Message)"
}

$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing) {
  Write-Log "existing service: status=$($existing.Status)"
  & $regExe export "HKLM\SYSTEM\CurrentControlSet\Services\$ServiceName" "$backupDir\SunshineService-before.reg" /y | Out-Null
  Write-Log "reg export rc=$LASTEXITCODE"
  & $scExe qc $ServiceName 2>&1 | Out-File -LiteralPath "$backupDir\SunshineService-before-qc.txt" -Encoding UTF8
  if ($existing.Status -ne 'Stopped') {
    & $scExe stop $ServiceName | Out-Null
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ((Get-Service -Name $ServiceName).Status -ne 'Stopped' -and $sw.Elapsed.TotalSeconds -lt 25) { Start-Sleep -Milliseconds 300 }
    Write-Log "stop rc=$LASTEXITCODE waited=$([int]$sw.Elapsed.TotalSeconds)s status=$((Get-Service -Name $ServiceName).Status)"
  }
  & $scExe config $ServiceName binPath= ('"' + $svcExe + '"') start= auto obj= LocalSystem | Out-Null
  Write-Log "sc config rc=$LASTEXITCODE"
} else {
  & $scExe create $ServiceName binPath= ('"' + $svcExe + '"') start= auto obj= LocalSystem DisplayName= 'Sunshine Service' | Out-Null
  Write-Log "sc create rc=$LASTEXITCODE"
  & $scExe description $ServiceName 'SunMoonLink host service (Sunshine-Foundation core)' | Out-Null
}

# sc 会把命令行上的引号吃掉，路径带空格时必须自己把 ImagePath 写回带引号的形式，
# 否则 SCM 会按 C:\Program.exe 之类的前缀去找程序（不安全，重启后可能起不来）
$svcKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName"
try {
  Set-ItemProperty -LiteralPath $svcKey -Name ImagePath -Value ('"' + $svcExe + '"') -Type ExpandString -ErrorAction Stop
  Write-Log "imagePath set to quoted form"
} catch {
  Write-Log "WARN: set imagePath failed: $($_.Exception.Message)"
}

# 0.3-28：覆盖安装/升级时 config 已存在就整份不动 —— 不 seed、不覆盖、不重写，
# sunshine_state.json 一个字节都不碰（否则重装会换掉配对身份，卸载侧保留配置白做了）。
# 只有全新安装（config 目录不存在）才铺模板；个别文件整份缺失时才补，不做键级 merge。
$cfgDir = Join-Path $InstallDir 'config'
$cfgExisted = Test-Path -LiteralPath $cfgDir
New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
foreach ($f in @('apps.json', 'sunshine.conf')) {
  $dst = Join-Path $cfgDir $f
  if (-not (Test-Path -LiteralPath $dst)) {
    $src = Join-Path $InstallDir ("config-template\" + $f)
    if (Test-Path -LiteralPath $src) {
      Copy-Item -LiteralPath $src -Destination $dst -Force
      Write-Log "seed config: $f"
    } else {
      Write-Log "WARN: template missing $src"
    }
  } else {
    Write-Log "keep existing config: $f"
  }
}
if ($cfgExisted) {
  Write-Log "config preserved (existing, not seeded)"
} else {
  Write-Log "config seeded (fresh install)"
}

# 0.2-02：确保 sunshine.conf 里有 sml_client_cert（本机 client.crt 的字面绝对路径）。
# 服务以 LocalSystem 运行，按请求时读文件，所以这里只写路径、不要求证书此刻已存在；
# 应用首次启动 --gen-identity 生成证书后路由即生效。已存在该键（含空值）就替换，没有就追加。
try {
  $conf = Join-Path $cfgDir 'sunshine.conf'
  $certPath = Join-Path $env:LOCALAPPDATA 'SunMoonLink\client.crt'
  $line = "sml_client_cert = $certPath"
  if (Test-Path -LiteralPath $conf) {
    $raw = Get-Content -LiteralPath $conf -Raw -Encoding UTF8
    if ($raw -match '(?m)^\s*sml_client_cert\s*=.*$') {
      $raw = [regex]::Replace($raw, '(?m)^\s*sml_client_cert\s*=.*$', $line)
    } else {
      if (-not $raw.EndsWith("`n")) { $raw += "`r`n" }
      $raw += $line + "`r`n"
    }
    # 无 BOM 写回：5.1 的 Set-Content -Encoding UTF8 会加 EF BB BF，主机 parse_config 不认 BOM
    # （src/config.cpp:688-695 只把空格/制表/换行当空白），BOM 会粘在首行键名上静默失效。
    [System.IO.File]::WriteAllText($conf, $raw, (New-Object System.Text.UTF8Encoding($false)))
  } else {
    [System.IO.File]::WriteAllText($conf, ($line + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
  }
  Write-Log "sml_client_cert set to $certPath"
} catch {
  Write-Log "WARN: set sml_client_cert failed: $($_.Exception.Message)"
}

# 0.3-48 卡2：主机默认 stop_on_last_video_session = false（src/config.cpp:562）。
# 该键只在「全新安装、config 目录不存在」铺模板时带上；从 0.3.0 升级的机器 config 已存在，
# 上面的 seed 整份跳过 → 键永远缺失 → 功能对老用户不生效。故单独补这一个键：
# 只在缺失时追加，已存在（不论 true/false）一律不动，尊重用户已有设置；其它键与注释一字不改。
if ($conf -and (Test-Path -LiteralPath $conf)) {
  $raw = Get-Content -LiteralPath $conf -Raw -Encoding UTF8
  if ($raw -notmatch '(?m)^\s*stop_on_last_video_session\s*=') {
    if (-not $raw.EndsWith("`n")) { $raw += "`r`n" }
    $raw += "stop_on_last_video_session = true`r`n"
    # 必须不写 BOM：Windows PowerShell 5.1 的 Set-Content -Encoding UTF8 会加 BOM(EF BB BF)，
    # 而主机 parse_config 只把空格/制表/换行当空白（src/config.cpp:688-695），BOM 会粘到首行键名上，
    # 导致该键静默失效。本机现役 conf 首行就是真实键（min_log_level），故用 UTF8 无 BOM 原样写回。
    [System.IO.File]::WriteAllText($conf, $raw, (New-Object System.Text.UTF8Encoding($false)))
    Write-Log "config: stop_on_last_video_session appended (was missing)"
  } else {
    Write-Log "config: stop_on_last_video_session kept as-is (already present)"
  }
} else {
  Write-Log "WARN: config: stop_on_last_video_session skipped (no sunshine.conf)"
}

# 0.2-28（0.2-27 安装包审计第 12 条）：卸载项的 InstallLocation 一直是空值——
# electron-builder 只把 InstallLocation 写进 Software\<APP_GUID>，不写进 Uninstall 项。
# 这里在注册表里按 DisplayName 找到本产品的卸载项补写真实安装路径，
# 保证「设置 → 应用」里能看到安装位置、也便于后续排查。
$hives = @{ LocalMachine = [Microsoft.Win32.RegistryHive]::LocalMachine; CurrentUser = [Microsoft.Win32.RegistryHive]::CurrentUser }
$views = @{ Registry64 = [Microsoft.Win32.RegistryView]::Registry64; Registry32 = [Microsoft.Win32.RegistryView]::Registry32; Default = [Microsoft.Win32.RegistryView]::Default }
$uninstallRoots = @(
  @{ Hive = 'LocalMachine'; View = 'Registry64'; Path = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' },
  @{ Hive = 'LocalMachine'; View = 'Registry32'; Path = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' },
  @{ Hive = 'CurrentUser'; View = 'Default'; Path = 'Software\Microsoft\Windows\CurrentVersion\Uninstall' }
)
$uninstallFixCount = 0
foreach ($r in $uninstallRoots) {
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hives[$r.Hive], $views[$r.View])
    $key = $base.OpenSubKey($r.Path)
    if ($key) {
      foreach ($name in $key.GetSubKeyNames()) {
        $sub = $key.OpenSubKey($name, $true)
        if (-not $sub) { continue }
        try {
          $dn = [string]$sub.GetValue('DisplayName')
          if ($dn -like 'SunMoonLink*') {
            $sub.SetValue('InstallLocation', $InstallDir, 'String')
            $uninstallFixCount++
            Write-Log "uninstall key InstallLocation set: $($r.Hive)/$($r.View)/$name"
          }
        } finally { $sub.Close() }
      }
      $key.Close()
    }
    $base.Close()
  } catch {
    Write-Log "WARN: set InstallLocation failed ($($r.Hive)/$($r.View)): $($_.Exception.Message)"
  }
}
Write-Log "uninstall InstallLocation patched on $uninstallFixCount key(s)"

for ($i = 1; $i -le 2; $i++) {
  & $scExe start $ServiceName | Out-Null
  if ($LASTEXITCODE -eq 0) { break }
  Write-Log "start attempt $i rc=$LASTEXITCODE, retry after 4s"
  Start-Sleep -Seconds 4
}
Write-Log "sc start final rc=$LASTEXITCODE"

# 0.3-26：本程序创建的防火墙规则全在这里列名（netsh 建、名字固定）。
# 建完把「确实建成了的」名字写进 HKLM 记录，卸载时只按这份名单逐条精确等值删除；
# 不再保留「按名字含 Sunshine / SunMoonLink-* 模糊匹配」那种猜法。
foreach ($n in @('SunMoonLink Core (TCP)', 'SunMoonLink Core (UDP)')) {
  & $netshExe advfirewall firewall delete rule name="$n" | Out-Null
}
# 0.3-11：47990 是只能本机访问的管理面（只绑 127.0.0.1），防火墙不再给它放行入站；
# 放行了等于在文档和网络两层都说「可以远程管」，和实际收口自相矛盾。
& $netshExe advfirewall firewall add rule name="SunMoonLink Core (TCP)" dir=in action=allow protocol=TCP localport=47984,47989,48010 profile=any | Out-Null
Write-Log "fw tcp rc=$LASTEXITCODE"
& $netshExe advfirewall firewall add rule name="SunMoonLink Core (UDP)" dir=in action=allow protocol=UDP localport=47998-48000 profile=any | Out-Null
Write-Log "fw udp rc=$LASTEXITCODE"

# 记录：只登记「系统里现在真存在、DisplayName 完全等于本程序命名」的规则。
# 存 HKLM 并强制 64 位视图（Registry64）：安装/卸载脚本可能被 32 位（WOW64）安装器拉起来，
# 用默认视图会落到 WOW6432Node 去，换个位数的 shell 就互相读不到，记录等于丢了。
$fwCreated = @()
foreach ($n in @('SunMoonLink Core (TCP)', 'SunMoonLink Core (UDP)')) {
  $hit = @(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { [string]$_.DisplayName -ceq $n })
  if ($hit.Count -gt 0) {
    $fwCreated += $n
    Write-Log "fw rule created and recorded: '$n' ($($hit.Count) instance(s))"
  } else {
    Write-Log "WARN: fw rule '$n' not found after add, NOT recorded"
  }
}
$fwKey = 'SOFTWARE\SunMoonLink\Firewall'
if ($fwCreated.Count -gt 0) {
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $k = $base.CreateSubKey($fwKey)
    $k.SetValue('Rules', [string[]]$fwCreated, [Microsoft.Win32.RegistryValueKind]::MultiString)
    $k.SetValue('Schema', 1, [Microsoft.Win32.RegistryValueKind]::DWord)
    $k.SetValue('RecordedAt', (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'), [Microsoft.Win32.RegistryValueKind]::String)
    $k.Close()
    $base.Close()
    Write-Log "fw record written: HKLM\$fwKey\Rules = $($fwCreated -join ' | ')"
  } catch {
    Write-Log "WARN: write fw record failed: $($_.Exception.Message)"
  }
} else {
  Write-Log "WARN: no fw rule created, fw record skipped"
}

# 0.2-08：服务包装层 tools\sunshinesvc.exe 每次服务启动都会往
# config\telemetry\service_lifecycle.jsonl 追加本地生命周期记录（只有时间戳/PID/退出码/耗时等数字和固定词，
# 不含账号、设备名、路径或指纹；该进程无网络代码，gated core 遥测线程不启动、不读不发）。
# 0.3-48 更正（原文写的是「上游预编译，我们不构建它」，已不成立）：这份 exe 现在取 fork 构建目录的
# build\tools\sunshinesvc.exe（2026-12-21 00:46 构建，与上游同源、体积同为 3,819,069 B，仅构建不同），
# 随主机核一起从 fork 复制进 host\tools\，不再使用上游预编译那份。
# 安装结束时清空该目录，保证首装/覆盖装完成后不留历史记录。只清 telemetry 子目录，
# 绝不碰 config 下的 credentials、sunshine_state.json、apps.json、sunshine.conf。
# 服务运行中删文件已实测可行（包装层按事件开关文件，不独占句柄）；目录本身保留，包装层下次启动会自建。
Start-Sleep -Seconds 1
$teleDir = Join-Path $cfgDir 'telemetry'
try {
  if (Test-Path -LiteralPath $teleDir) {
    $teleChildren = @(Get-ChildItem -LiteralPath $teleDir -Force -ErrorAction Stop)
    foreach ($child in $teleChildren) {
      Remove-Item -LiteralPath $child.FullName -Recurse -Force -ErrorAction Stop
    }
    Write-Log "cleared config\telemetry: $($teleChildren.Count) child item(s) removed"
  } else {
    Write-Log "config\telemetry absent at install end, nothing to clear"
  }
} catch {
  Write-Log "WARN: clear config\telemetry failed: $($_.Exception.Message)"
}

# ======================= 0.3-11：出包自检两条断言 =======================
# 这两条不是「顺手记一笔」，是安装的成败条件：任一不成立就 exit 5，装完也不能算装好。

# C1：v0.3 不做 web UI。装完之后 assets 下不许出现 web 目录——出现就说明打包把前端又塞回来了，
# 或者旧版本的目录没清掉，两种都不是我们要交付的形态。
$webUiDir = Join-Path $InstallDir 'assets\web'
if (Test-Path -LiteralPath $webUiDir) {
  Write-Log "FATAL 0.3-11 C1: assets\web exists after install ($webUiDir) — v0.3 ships no web UI"
  Write-Log "install ABORTED (exit 5): packaged web UI present. log=$logFile"
  exit 5
}
Write-Log "assert 0.3-11 C1 ok: no assets\web in the package"

# A3：管理面（47990）只绑回环。netstat 里 47990 只允许出现 127.0.0.1；出现 0.0.0.0 或任何
# 局域网地址都说明监听收口没生效，按安装失败处理（不是打一行警告继续）。
$netstatExe = Join-Path $env:SystemRoot 'System32\netstat.exe'
$listenRows = @()
for ($i = 0; $i -lt 40; $i++) {
  $listenRows = @(& $netstatExe -ano | Select-String -Pattern '^\s*TCP\s+(\S+):47990\s+\S+\s+LISTENING' |
    ForEach-Object { $_.Matches[0].Groups[1].Value })
  if ($listenRows.Count -gt 0) { break }
  Start-Sleep -Milliseconds 250
}
if ($listenRows.Count -eq 0) {
  Write-Log "FATAL 0.3-11 A3: nothing is listening on 47990 after 10s — the management API did not come up"
  Write-Log "install ABORTED (exit 5): management listener missing. log=$logFile"
  exit 5
}
$nonLoopback = @($listenRows | Where-Object { $_ -ne '127.0.0.1' })
if ($nonLoopback.Count -gt 0) {
  Write-Log "FATAL 0.3-11 A3: 47990 listens on [$($nonLoopback -join ', ')] — it must be 127.0.0.1 only"
  Write-Log "install ABORTED (exit 5): management listener is not loopback-only. log=$logFile"
  exit 5
}
Write-Log "assert 0.3-11 A3 ok: 47990 listeners = $($listenRows -join ', ') (loopback only)"

$finalStatus = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
$finalPath = (Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName" -ErrorAction SilentlyContinue).ImagePath
Write-Log "final: status=$finalStatus imagePath=$finalPath"
if ($finalStatus -ne 'Running') { exit 3 }
exit 0