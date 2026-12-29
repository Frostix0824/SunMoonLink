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

# ======================= 0.3-39 虚拟显示器驱动（VDD）随包安装 =======================
# 本卡只做「驱动装进来 / 卸干净」，四种屏幕模式的任何逻辑都不在这里（下一张卡）。
# 关键事实（实机验证见 docs/0.3-39-VDD随包与安装卸载.md）：
#   1) 驱动包 MttVDD.inf 是 UMDF2 + IddCx 用户态驱动（无自有内核 .sys），签名是 SignPath Foundation
#      （第三方 OSS 代码签名，非微软 WHQL）。Win11 安全启动开启下也能装，不需要关安全启动、
#      不需要 testsigning —— 但装包前必须把发布者证书导入 LocalMachine\TrustedPublisher，
#      否则 drvinst 会弹「你想安装这个设备软件吗」的交互框，静默安装会永久卡住。
#   2) pnputil 只能把驱动包装进 DriverStore，造不出设备实例；建 ROOT 设备节点用随包的 nefconw.exe。
#   3) VDD 缺省 settings 是 monitors.count=1：设备一启动就会立刻多出一块扩展屏。
#      所以「已安装、未启用」= 建设备节点后立刻禁用（禁用后监视器子节点变 phantom，桌面不多屏）。
#   4) 只处理我们登记过的那一份：按 Provider(MikeTheTech) + 硬件 ID(Root\MttVDD) 精确匹配，
#      机器上已有的第三方虚拟显示器（Parsec / GameViewer / Zako 等）一个字都不碰；
#      若同款 VDD 已存在但不是本程序装的（用户自装）→ 整体跳过，不覆盖、不删除。
$vddPayload = Join-Path $InstallDir 'resources\vdd'
$vddManifestPath = Join-Path $vddPayload 'manifest.json'
$vddRecordKey = 'SOFTWARE\SunMoonLink\Vdd'
$vddSettingsDir = 'C:\VirtualDisplayDriver'
$pnputilExe = Resolve-SystemExe 'pnputil.exe'

# 0.3-41：原先这里直接调 Get-FileHash。实测在安装器起的 PowerShell 上下文里这个 cmdlet 根本不存在
# （"无法将 Get-FileHash 项识别为 cmdlet"，本机模块被遮蔽、Utility 只加载了旧版本），而 $ErrorActionPreference='Continue'
# 把 "命令不存在" 吞掉，$h 为空、被当成「哈希不符」中止安装，日志里只剩一对空括号。
# 改成用 .NET 直接算 —— 不依赖任何 cmdlet，也不受模块加载状况影响。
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

function Set-VddRecord([hashtable]$values) {
  # 强制 64 位视图，理由同防火墙记录：32 位（WOW64）安装器拉起来时默认视图会落到 WOW6432Node，记录等于丢了
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $k = $base.CreateSubKey($vddRecordKey)
    foreach ($name in @($values.Keys)) {
      $v = $values[$name]
      if ($v -is [string[]]) { $k.SetValue($name, [string[]]$v, [Microsoft.Win32.RegistryValueKind]::MultiString) }
      else { $k.SetValue($name, [string]$v, [Microsoft.Win32.RegistryValueKind]::String) }
    }
    $k.Close()
    $base.Close()
    return $true
  } catch {
    Write-Log "WARN: write vdd record failed: $($_.Exception.Message)"
    return $false
  }
}

function Remove-VddRecord {
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $k = $base.OpenSubKey($vddRecordKey, $true)
    if ($k) { $k.Close(); $base.DeleteSubKeyTree($vddRecordKey, $false); Write-Log "vdd record removed: HKLM\$vddRecordKey" }
    $parent = $base.OpenSubKey('SOFTWARE\SunMoonLink', $true)
    if ($parent) {
      $empty = ($parent.SubKeyCount -eq 0 -and $parent.ValueCount -eq 0)
      $parent.Close()
      if ($empty) { $base.DeleteSubKeyTree('SOFTWARE\SunMoonLink', $false) }
    }
    $base.Close()
  } catch { Write-Log "WARN: remove vdd record failed: $($_.Exception.Message)" }
}

# 硬件 ID 精确等值匹配（不按 friendly name / DisplayName 猜）。CIM 只列在场设备，正好用来判「是不是有人先装了」
function Get-VddDevices([string]$hwid) {
  $hits = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object {
      (@($_.HardwareID) | Where-Object { $_ -ieq $hwid }).Count -gt 0
    })
  return @($hits | ForEach-Object {
      [pscustomobject]@{
        InstanceId = [string]$_.PNPDeviceID
        Status     = [string]$_.Status
        ProblemCode = [int]$_.ConfigManagerErrorCode
        HardwareID = @($_.HardwareID)
      }
    })
}

function Get-VddEntityByInstance([string]$instanceId) {
  $hit = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { [string]$_.PNPDeviceID -ieq $instanceId })
  if ($hit.Count -eq 0) { return $null }
  return [pscustomobject]@{ InstanceId = [string]$hit[0].PNPDeviceID; Status = [string]$hit[0].Status; ProblemCode = [int]$hit[0].ConfigManagerErrorCode; HardwareID = @($hit[0].HardwareID) }
}

# DriverStore 里的包：Original Name + Provider Name + Driver Version 三项精确匹配才算我们的那份
# 0.3-41：pnputil 的字段名是**本地化**的。同一台机器上，我的普通会话输出英文段落，
# 安装器提权上下文里输出中文（「发布名称 / 提供程序名称」），原来只认英文标签，结果
# add-driver 明明成功（日志里有「已成功添加驱动程序程序包」「发布名称: oem7.inf」），
# 复核时一个包都解析不到，被判成「不在存储里」并整套回滚。两种语言都认；都解析不到再退回读 INF。
function Get-VddStorePackages([string]$infName, [string]$provider, [string]$knownVersion) {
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
    if ($knownVersion -and $ver -and ($ver -notlike "*$knownVersion*")) { Write-Log "vdd: store package $pub version=$ver (expected $knownVersion)" }
    $found += [pscustomobject]@{ PublishedName = $pub; OriginalName = $origName; Provider = $prov; Version = $ver }
  }
  if ($found.Count -eq 0) {
    # 兜底：直接读 %SystemRoot%\INF\oem*.inf。文件内容格式与系统语言无关，一定能认。
    $found = @(Get-VddStorePackagesFromInf $infName $provider)
    if ($found.Count -gt 0 -and $raw) { Write-Log "vdd: pnputil 输出无法解析（疑似本地化字段名），改用 INF 文件识别：$($found -join ', ')" }
  }
  return $found
}

function Get-VddStorePackagesFromInf([string]$infName, [string]$provider) {
  $res = @()
  foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $env:SystemRoot 'INF') -Filter 'oem*.inf' -Force -ErrorAction SilentlyContinue)) {
    try { $txt = [IO.File]::ReadAllText($f.FullName) } catch { continue }
    if ($txt -notmatch '(?im)^\s*Provider\s*=\s*"?([^"\r\n]+)"?') { continue }
    $prov = $Matches[1].Trim()
    if ($provider -and $prov -ine $provider) { continue }
    $ver = ''
    if ($txt -match '(?im)^\s*DriverVer\s*=\s*[^,\r\n]*,\s*([^\r\n]+)') { $ver = $Matches[1].Trim() }
    $res += [pscustomobject]@{ PublishedName = $f.Name; OriginalName = $infName; Provider = $prov; Version = $ver }
  }
  return $res
}

function Add-VddPublisherCerts([string]$catPath) {
  # 从 .cat 里取出整条证书链（叶+中间+根），只补进 LocalMachine\TrustedPublisher 里缺的那几张
  $added = @()
  $col = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2Collection
  $col.Import([IO.File]::ReadAllBytes($catPath))
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher', 'LocalMachine')
  $store.Open('ReadWrite')
  foreach ($c in $col) {
    $exists = @($store.Certificates | Where-Object { $_.Thumbprint -eq $c.Thumbprint }).Count
    if ($exists -eq 0) {
      $store.Add($c)
      $added += $c.Thumbprint
      Write-Log "vdd: publisher cert added to TrustedPublisher: $($c.Subject) [$($c.Thumbprint)]"
    } else {
      Write-Log "vdd: publisher cert already trusted, kept: [$($c.Thumbprint)]"
    }
  }
  $store.Close()
  return $added
}

function Remove-VddPublisherCerts([string[]]$thumbs) {
  # 只按记录里的指纹删（绝不按 Subject 模糊匹配），漏删/多删都记日志
  $removed = @()
  $left = @()
  if (-not $thumbs -or $thumbs.Count -eq 0) { return [pscustomobject]@{ Removed = $removed; Left = $left } }
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher', 'LocalMachine')
  $store.Open('ReadWrite')
  foreach ($tp in $thumbs) {
    $hit = @($store.Certificates | Where-Object { $_.Thumbprint -eq $tp })
    if ($hit.Count -eq 0) { continue }
    foreach ($c in $hit) { $store.Remove($c) }
    $removed += $tp
  }
  $store.Close()
  $store.Open('ReadOnly')
  foreach ($tp in $thumbs) {
    if (@($store.Certificates | Where-Object { $_.Thumbprint -eq $tp }).Count -gt 0) { $left += $tp }
  }
  $store.Close()
  return [pscustomobject]@{ Removed = $removed; Left = $left }
}

# 回滚 / 卸载共用：按记录精确移除「本程序装的那一份」，重复跑不报错（幂等）
function Remove-VddArtifacts([hashtable]$rec, [string]$why, [string]$hwid) {
  Write-Log "vdd: removing installed artifacts ($why)"
  $recDev = [string]$rec['DeviceInstanceId']
  $recPub = [string]$rec['PublishedName']
  $recCerts = @($rec['AddedCertThumbs'] | Where-Object { $_ })
  $recSettingsCreated = [string]$rec['SettingsCreated']
  $recChildren = @($rec['MonitorInstanceIds'] | Where-Object { $_ })

  # 1) 先删记录过的监视器子节点（禁用状态下它们是 phantom，父节点删掉后不会自己消失）
  foreach ($child in $recChildren) {
    $d = @(Get-PnpDevice -InstanceId $child -ErrorAction SilentlyContinue)
    if ($d.Count -eq 0) { Write-Log "vdd: recorded monitor node already gone: $child"; continue }
    & $pnputilExe /remove-device $child 2>&1 | ForEach-Object { Write-Log "vdd: remove-device($child): $_" }
    Write-Log "vdd: remove-device($child) rc=$LASTEXITCODE"
  }

  # 2) 删记录过的设备实例（只认实例 ID，绝不按硬件 ID 批量删 —— 那会连用户自装的同款一起删掉）
  if ($recDev) {
    $ent = Get-VddEntityByInstance $recDev
    if (-not $ent) {
      Write-Log "vdd: recorded device already gone: $recDev"
    } elseif ((@($ent.HardwareID) | Where-Object { $_ -ieq $hwid }).Count -eq 0) {
      Write-Log "vdd: recorded device $recDev no longer carries $hwid, left untouched"
    } else {
      & $pnputilExe /remove-device $recDev 2>&1 | ForEach-Object { Write-Log "vdd: remove-device($recDev): $_" }
      Write-Log "vdd: remove-device($recDev) rc=$LASTEXITCODE"
    }
  } else {
    # 兜底：本次安装中途失败时可能还没来得及记录实例 ID（刚建完节点就出错）。
    # 安装前已确认机器上没有同款在用的虚拟显示器，此刻在场的就是本次新建的，不可能是别人的 ——
    # 按硬件 ID 找到这些「无主的自家节点」删掉，避免回滚留下一个没有驱动的空设备。
    $orphans = @(Get-VddDevices $hwid)
    foreach ($o in $orphans) {
      Write-Log "vdd: rollback fallback: removing unrecorded node $($o.InstanceId)"
      & $pnputilExe /remove-device $o.InstanceId 2>&1 | ForEach-Object { Write-Log "vdd: remove-device($($o.InstanceId)): $_" }
      Write-Log "vdd: remove-device($($o.InstanceId)) rc=$LASTEXITCODE"
    }
    if ($orphans.Count -eq 0) { Write-Log "vdd: rollback fallback: no unrecorded node found" }
  }

  # 3) 删记录过的驱动包（Published Name 精确等值）
  if ($recPub) {
    if (Test-Path -LiteralPath (Join-Path $env:SystemRoot "INF\$recPub")) {
      & $pnputilExe /delete-driver $recPub /uninstall /force 2>&1 | ForEach-Object { Write-Log "vdd: delete-driver($recPub): $_" }
      Write-Log "vdd: delete-driver($recPub) rc=$LASTEXITCODE"
    } else {
      Write-Log "vdd: driver package already absent from store: $recPub"
    }
  }

  # 4) 删本程序导入的发布者证书（只按指纹）
  $certRes = Remove-VddPublisherCerts $recCerts
  if ($certRes.Removed.Count -gt 0) { Write-Log ("vdd: publisher certs removed: " + ($certRes.Removed -join ', ')) }
  if ($certRes.Left.Count -gt 0) { Write-Log ("WARN: vdd publisher certs still present: " + ($certRes.Left -join ', ')) }

  # 5) 设置目录：只在「本程序创建」时才删（用户自装 VDD 的同名目录不动）
  if ($recSettingsCreated -eq '1') {
    if (Test-Path -LiteralPath $vddSettingsDir) {
      Remove-Item -LiteralPath $vddSettingsDir -Recurse -Force -ErrorAction SilentlyContinue
      Write-Log "vdd: settings dir removed: $vddSettingsDir"
    } else {
      Write-Log "vdd: settings dir already absent: $vddSettingsDir"
    }
  } else {
    Write-Log "vdd: settings dir not created by us, left untouched: $vddSettingsDir"
  }

  # 6) 记录本身
  Remove-VddRecord
}

function Install-Vdd {
  if (-not (Test-Path -LiteralPath $vddManifestPath)) {
    Write-Log "FATAL: vdd payload manifest missing: $vddManifestPath（安装包不完整）"
    Write-Log "install ABORTED (exit 4): nothing was installed, service/firewall untouched. log=$logFile"
    exit 4
  }
  $m = Get-Content -LiteralPath $vddManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $drv = $m.driver
  $hwid = [string]$drv.hardwareId
  $infName = [string]$drv.infName
  $provider = [string]$drv.provider
  $drvVersion = [string]$drv.driverVersion

  # --- 0) 清单核对：文件名 + 字节数 + SHA256，一个不对就中止（不装一半） ---
  foreach ($f in @($drv.files)) {
    $p = Join-Path $vddPayload ([string]$f.relPath)
    if (-not (Test-Path -LiteralPath $p)) { Write-Log "FATAL: vdd payload file missing: $p"; exit 4 }
    $len = (Get-Item -LiteralPath $p).Length
    if ($len -ne [int64]$f.bytes) { Write-Log "FATAL: vdd payload size mismatch: $p ($len != $($f.bytes))"; exit 4 }
    $h = Get-FileSha256 $p
    if (-not $h) { Write-Log "FATAL: vdd payload hash unreadable (5 attempts, see WARN lines): $p"; exit 4 }
    if ($h -ne ([string]$f.sha256).ToUpperInvariant()) { Write-Log "FATAL: vdd payload sha256 mismatch: $p (actual $h)"; exit 4 }
    Write-Log "vdd: payload verified $($f.relPath) ($len bytes, sha256 ok)"
  }
  foreach ($t in @($drv.tools)) {
    $p = Join-Path $vddPayload ([string]$t.relPath)
    if (-not (Test-Path -LiteralPath $p)) { Write-Log "FATAL: vdd tool missing: $p"; exit 4 }
    $h = Get-FileSha256 $p
    if (-not $h) { Write-Log "FATAL: vdd tool hash unreadable (5 attempts, see WARN lines): $p"; exit 4 }
    if ($h -ne ([string]$t.sha256).ToUpperInvariant()) { Write-Log "FATAL: vdd tool sha256 mismatch: $p (actual $h)"; exit 4 }
    Write-Log "vdd: tool verified $($t.relPath) ($($t.product) $($t.version), sha256 ok)"
  }

  # --- 1) 现状判定：已装（我们装的）/ 用户自装同款 / 干净 ---
  $rec = Read-VddRecord
  # 0.6.3-C1.5：外部安装记录（用户自装 VDD 的最小登记，Source=external）必须在任何已装判定 / 残渣清理之前拦截。
  # 外部安装记录没有 PublishedName / AddedCertThumbs / SettingsCreated，若放进下面「记录存在但驱动包不完整」分支，
  # 重装时会被当成残渣清理，把用户自己的设备删掉。命中时只确认设备还在、写日志，然后原样 return，什么都不动。
  if ($rec.Count -gt 0 -and ([string]$rec['Source']) -ieq 'external') {
    $extDev = [string]$rec['DeviceInstanceId']
    $extEnt = $null
    if ($extDev) { $extEnt = Get-VddEntityByInstance $extDev }
    if ($extEnt) {
      Write-Log "vdd: external install record present, keep device untouched: instance=$extDev status=$($extEnt.Status) problemCode=$($extEnt.ProblemCode)"
    } else {
      Write-Log "vdd: external install record present, keep device untouched: instance=$extDev device-not-enumerated"
    }
    return
  }
  $recDev = [string]$rec['DeviceInstanceId']
  $recPub = [string]$rec['PublishedName']
  $recEntity = $null
  if ($recDev) { $recEntity = Get-VddEntityByInstance $recDev }
  $oursPresent = ($null -ne $recEntity)
  $oursDisabled = $false
  if ($oursPresent) { $oursDisabled = ($recEntity.ProblemCode -eq 22) }   # 22 = CM_PROB_DISABLED
  $oursPackage = $false
  if ($recPub -and (Test-Path -LiteralPath (Join-Path $env:SystemRoot "INF\$recPub"))) { $oursPackage = $true }

  if ($rec.Count -gt 0 -and $oursPresent -and $oursPackage) {
    Write-Log "vdd: already installed by us (device=$recDev package=$recPub disabled=$oursDisabled), keep as-is"
    if (-not $oursDisabled) {
      # 覆盖安装遇到「上一版没禁用」的半状态：补成「已安装、未启用」，不留下一块多出来的屏
      & $pnputilExe /disable-device $recDev 2>&1 | ForEach-Object { Write-Log "vdd: disable-device($recDev): $_" }
      Write-Log "vdd: disable-device($recDev) rc=$LASTEXITCODE"
    }
    return
  }
  if ($rec.Count -gt 0) {
    Write-Log "vdd: record exists but artifacts incomplete (device=$oursPresent package=$oursPackage), cleaning leftovers first"
    Remove-VddArtifacts $rec 'stale record cleanup' $hwid
  }

  $foreign = @(Get-VddDevices $hwid)
  if ($foreign.Count -gt 0) {
    # 0.6.3-C1.5：硬件 ID 撞上但不是本程序装的＝用户自装同款 VDD。
    # 不覆盖、不删除、不改启停、不加证书、不建设置目录；只写一条最小登记（定位设备所需的最小字段 + 来源标记），
    # 让主机侧能定位并继续用这块屏；卸载只删这条登记，不删设备。
    $extInst = [string]$foreign[0].InstanceId
    $prov = (Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue | Where-Object { $_.DeviceID -eq $extInst } | Select-Object -First 1).DriverProviderName
    Write-Log "vdd: pre-existing VDD detected (user-installed), registering only: instance=$extInst provider=$prov status=$($foreign[0].Status) problemCode=$($foreign[0].ProblemCode)"
    Write-Log "vdd: 外部安装，不归本程序管理，卸载只删登记不删设备"
    $extOk = Set-VddRecord @{
      Schema           = '1'
      Stage            = 'external'
      Source           = 'external'
      DeviceInstanceId = $extInst
      InstalledAt      = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    }
    if (-not $extOk) {
      Write-Log "WARN: vdd external minimal record write failed (instance=$extInst); 安装继续，设备保持原样（主机侧自检仍会拦）"
      return
    }
    Write-Log "vdd: external minimal record written: instance=$extInst source=external (fields: Schema Stage Source DeviceInstanceId InstalledAt)"
    return
  }

  # --- 2) 装：证书 -> 驱动包 -> 设备节点 -> 禁用。任一失败回滚到「完全没装过」 ---
  $stage = 'cert'
  try {
    $added = Add-VddPublisherCerts (Join-Path $vddPayload ([string]$drv.catalogName))
    Set-VddRecord @{ Schema = '1'; Stage = 'cert'; AddedCertThumbs = [string[]]$added; InfName = $infName; DriverVersion = $drvVersion } | Out-Null

    $stage = 'add-driver'
    $out = & $pnputilExe /add-driver (Join-Path $vddPayload $infName) 2>&1 | Out-String
    $rc = $LASTEXITCODE
    foreach ($line in ($out -split "`r?`n")) { if ($line.Trim()) { Write-Log "vdd: pnputil add-driver: $($line.Trim())" } }
    Write-Log "vdd: pnputil /add-driver rc=$rc"
    if ($rc -ne 0) { throw "pnputil /add-driver rc=$rc" }
    $all = @(Get-VddStorePackages $infName $provider $drvVersion | Where-Object { $_.Provider -ieq $provider })
    if ($all.Count -eq 0) { throw "driver package (Original=$infName Provider=$provider) not found in store after add-driver" }
    # 同一种驱动可能留着好几份（旧版没清干净）：先挑版本号对得上的，再挑发布名序号最大的（刚加进去的那份）
    $pkg = @($all | Where-Object { $_.Version -and $_.Version -like "*$drvVersion*" })
    if ($pkg.Count -eq 0) { $pkg = $all }
    $pkg = @($pkg | Sort-Object { if ($_.PublishedName -match '(?i)oem(\d+)\.inf$') { [int]$Matches[1] } else { -1 } } -Descending)
    $published = [string]$pkg[0].PublishedName
    if (-not $published) { throw "cannot resolve Published Name for $infName" }
    Write-Log "vdd: package staged as published name $published (Original=$($pkg[0].OriginalName) Provider=$($pkg[0].Provider) Version=$($pkg[0].Version))"
    Set-VddRecord @{ Schema = '1'; Stage = 'add-driver'; AddedCertThumbs = [string[]]$added; InfName = $infName; DriverVersion = $drvVersion; PublishedName = $published } | Out-Null

    $stage = 'create-device'
    $nefcon = Join-Path $vddPayload ([string]$drv.tools[0].relPath)
    $out = & $nefcon install (Join-Path $vddPayload $infName) $hwid --no-duplicates 2>&1 | Out-String
    $rc = $LASTEXITCODE
    foreach ($line in ($out -split "`r?`n")) { if ($line.Trim()) { Write-Log "vdd: nefcon: $($line.Trim())" } }
    Write-Log "vdd: nefcon install rc=$rc"
    if ($rc -ne 0) { throw "nefcon install rc=$rc" }

    $dev = @(Get-VddDevices $hwid)
    if ($dev.Count -eq 0) { throw "device node with hardware id $hwid not found after nefcon install" }
    $inst = [string]$dev[0].InstanceId
    $children = @()
    try {
      $kids = @(Get-PnpDeviceProperty -InstanceId $inst -KeyName 'DEVPKEY_Device_Children' -ErrorAction SilentlyContinue).Data
      if ($kids) { $children = @($kids | Where-Object { $_ }) }
    } catch { }
    Write-Log "vdd: device instance=$inst status=$($dev[0].Status) problemCode=$($dev[0].ProblemCode) children=$($children -join ',')"
    Set-VddRecord @{ Schema = '1'; Stage = 'create-device'; AddedCertThumbs = [string[]]$added; InfName = $infName; DriverVersion = $drvVersion; PublishedName = $published; DeviceInstanceId = $inst; MonitorInstanceIds = [string[]]$children } | Out-Null

    # 设置目录：只有本程序第一次创建时才写；已存在（用户自装 VDD 的）不覆盖
    $settingsCreated = '0'
    if (-not (Test-Path -LiteralPath $vddSettingsDir)) {
      New-Item -ItemType Directory -Force -Path $vddSettingsDir | Out-Null
      Copy-Item -LiteralPath (Join-Path $vddPayload 'vdd_settings.xml') -Destination (Join-Path $vddSettingsDir 'vdd_settings.xml') -Force
      $settingsCreated = '1'
      Write-Log "vdd: settings seeded: $vddSettingsDir\vdd_settings.xml (created by us)"
    } else {
      Write-Log "vdd: settings dir already exists, left untouched: $vddSettingsDir"
    }
    # 立刻把「设置目录是不是我们建的」落进记录：万一后面（禁用/校验）失败，
    # 回滚才知道这个目录要不要删 —— 不落记录的话回滚会把它留下变成残留。
    Set-VddRecord @{ Schema = '1'; Stage = 'settings'; AddedCertThumbs = [string[]]$added; InfName = $infName; DriverVersion = $drvVersion; PublishedName = $published; DeviceInstanceId = $inst; MonitorInstanceIds = [string[]]$children; SettingsDir = $vddSettingsDir; SettingsCreated = $settingsCreated } | Out-Null

    # 默认不启用：禁用设备节点，桌面不新增任何屏（四模式下一张卡再动）
    $stage = 'disable'
    & $pnputilExe /disable-device $inst 2>&1 | ForEach-Object { Write-Log "vdd: disable-device($inst): $_" }
    Write-Log "vdd: disable-device($inst) rc=$LASTEXITCODE"
    Start-Sleep -Seconds 2
    $ent2 = Get-VddEntityByInstance $inst
    $problemCode = if ($ent2) { $ent2.ProblemCode } else { -1 }
    if ($problemCode -ne 22) { throw "device not disabled after disable-device (ConfigManagerErrorCode=$problemCode)" }
    Write-Log "vdd: device disabled (CM_PROB_DISABLED), no virtual monitor enabled"

    # 禁用之后父节点的子设备列表会变空（监视器子节点转成 phantom 并从枚举里消失），
    # 所以把「禁用之前」抓到的 children 一起并入记录 —— 卸载时这些 phantom 监视器节点必须按实例 ID 删掉，
    # 否则每装一次就在 PnP 里留一条隐藏设备。
    $kids2 = @()
    try {
      $kids2 = @(Get-PnpDeviceProperty -InstanceId $inst -KeyName 'DEVPKEY_Device_Children' -ErrorAction SilentlyContinue).Data
    } catch { }
    $allKids = @(@($children) + @($kids2) | Where-Object { $_ } | Sort-Object -Unique)
    if (@($kids2 | Where-Object { $_ }).Count -eq 0 -and $children.Count -gt 0) {
      Write-Log "vdd: children list empty after disable, using pre-disable snapshot ($($children.Count) node(s)) for record"
    }
    Set-VddRecord @{ Schema = '1'; Stage = 'installed'; AddedCertThumbs = [string[]]$added; InfName = $infName; DriverVersion = $drvVersion; PublishedName = $published; DeviceInstanceId = $inst; MonitorInstanceIds = [string[]]$allKids; SettingsDir = $vddSettingsDir; SettingsCreated = $settingsCreated; InstalledAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') } | Out-Null
    Write-Log "vdd: install OK (driver=$drvVersion published=$published instance=$inst disabled=yes settingsCreated=$settingsCreated monitorNodes=$($allKids.Count))"
  } catch {
    Write-Log "FATAL: vdd install failed at stage '$stage': $($_.Exception.Message)"
    $cur = Read-VddRecord
    if ($cur.Count -gt 0) { Remove-VddArtifacts $cur "install rollback (stage=$stage)" $hwid }
    Write-Log "install ABORTED (exit 4): vdd rollback done, service/firewall untouched. log=$logFile"
    exit 4
  }
}

Install-Vdd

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

# ======================= 0.3-41 T0-4：虚拟显示特权助手（随包安装） =======================
# 安装顺序：驱动(Install-Vdd) → host 服务 → 助手服务。
#   助手在驱动之后装：它的启动自检只读 HKLM\SOFTWARE\SunMoonLink\Vdd 记录 + 按硬件 ID 枚举设备，
#   驱动没装时读不到记录 → 自检判"无快照/无记录"直接干净启动，不会崩。
# 助手 exe 落在 $InstallDir\tools\vdd-assistant\，服务 ImagePath 指向它（卸载时先停服务再删文件）。
# 助手只开本地命名管道，不监听外部端口；启用失败按 FATAL 处理，exit 3，不静默放行。
$assistantSrc = Join-Path $InstallDir 'resources\vdd-assistant'
$assistantDir = Join-Path $InstallDir 'tools\vdd-assistant'
$assistantExe = Join-Path $assistantDir 'VddAssistant.exe'
if (-not (Test-Path -LiteralPath (Join-Path $assistantSrc 'VddAssistant.exe'))) {
  Write-Log "FATAL: assistant payload missing: $assistantSrc\VddAssistant.exe（安装包不完整）"
  Write-Log "install ABORTED (exit 4): assistant payload missing. log=$logFile"
  exit 4
}
New-Item -ItemType Directory -Force -Path $assistantDir | Out-Null
Copy-Item -LiteralPath (Join-Path $assistantSrc 'VddAssistant.exe') -Destination $assistantExe -Force
$assistantClient = Join-Path $assistantSrc 'vddc.ps1'
if (Test-Path -LiteralPath $assistantClient) {
  Copy-Item -LiteralPath $assistantClient -Destination (Join-Path $assistantDir 'vddc.ps1') -Force
}
$assistantMeta = Get-Item -LiteralPath $assistantExe
Write-Log "assistant staged: $assistantExe ($($assistantMeta.Length) bytes)"
$assistOut = & $assistantExe --install 2>&1 | Out-String
$assistRc = $LASTEXITCODE
foreach ($line in ($assistOut -split "`r?`n")) { if ($line.Trim()) { Write-Log "assistant: $($line.Trim())" } }
Write-Log "assistant --install rc=$assistRc"
if ($assistRc -ne 0) {
  Write-Log "install ABORTED (exit 3): assistant install failed rc=$assistRc. log=$logFile"
  exit 3
}
# 0.3-41 修复：sc start 是异步的，刚返回时服务是 StartPending，不能立刻断言 Running，
# 否则正常安装也会被判成失败（实测 R1 覆盖安装 exit=3 就是这个竞态）。这里最多等 15s。
$assistSvc = $null
for ($i = 0; $i -lt 60; $i++) {
  $assistSvc = Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue
  if ($assistSvc -and $assistSvc.Status -eq 'Running') { break }
  Start-Sleep -Milliseconds 250
}
Write-Log "assistant service: status=$($assistSvc.Status) startType=$($assistSvc.StartType)"
if (-not $assistSvc -or $assistSvc.Status -ne 'Running') {
  Write-Log "install ABORTED (exit 3): assistant service not running after 15s. log=$logFile"
  exit 3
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