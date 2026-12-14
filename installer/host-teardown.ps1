param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ServiceName = 'SunshineService',
  [switch]$RemoveConfig,
  # 0.3-29：由 installer.nsh 传进来，说明这次卸载是谁触发的、为什么这么选。
  # 静默卸载（/S，升级流程调用）默认保留配置；交互卸载默认彻底删除。
  [string]$ModeReason = ''
)

# 卸载：停服务 -> 删服务 -> 删防火墙 -> 按选择删配置 -> 清本机身份与缓存 -> 断言
# 0.3-26：防火墙只删 host-setup 安装期登记在 HKLM\SOFTWARE\SunMoonLink\Firewall\Rules（64 位视图）里的名字，
#           逐条精确等值（-ceq），不用 -like、不带通配符；没有记录就跳过并写一行日志，
#           绝不按「名字含 Sunshine / SunMoonLink-*」猜（避免误删用户自建的独立 Sunshine 规则）。
#           删除清单写进 install-log.txt。
# 0.2-28（0.2-27 安装包审计第 7/6/9 条）：
#   凭据类无条件删除 —— config\credentials（主机证书+私钥）、config\local-auth.token、
#   config\sunshine_state.json（uniqueid/信任名单/配对口令哈希）、config\startup_guard.json，
#   以及 %LOCALAPPDATA%\SunMoonLink 下的 client.crt/client.key/client.uid（本机客户端私钥）。
#   保留配置模式从此只保留用户配置（apps.json / sunshine.conf）：主机身份证书一删，
#   旧配对记录必然失效，继续留着 state.json 只是留隐患。
#   可再生目录无条件清理：telemetry / covers / crashes / logs_archive / sparxie(posters,tmp) /
#   components / art-metadata。
#   %APPDATA%\SunMoonLink 按设计保留（config.json 等用户配置），但只清 Electron 缓存产物：
#   0 字节锁文件与空目录（审计第 9 条的 12 个 0 字节文件 / 3 个空目录）。
#   末段对上述路径做「清理后不存在」断言，未清干净写 FAIL 并以退出码 4 返回。
# 0.2-28 追加（实机验证发现）：
#   - config\local-auth.token 由 core(LocalSystem) 建，DACL 只给管理员「读+同步」，没有 DELETE，
#     直接删会 Access denied —— 用 Remove-Hardened 接管所有权再删（只对本脚本要删的路径做）。
#   - %APPDATA% 的 0 字节文件还分布在 Extension State / Shared Dictionary 等目录，一并纳入；
#     清理两遍，第二遍在断言前，用来吃掉运行中客户端刚重建的锁文件。
$ErrorActionPreference = 'Continue'
# 0.3-31：卸载日志改落到 %ProgramData%\SunMoonLink\logs\uninstall-<时间戳>.log。
# 原来写在 $INSTDIR\backup\install-log.txt，而 customRemoveFiles 里的 RMDir /r "$INSTDIR"
# 会把整个安装目录（含这份日志）删掉，uninstall begin / uninstall mode / SUMMARY 三行
# 就跟着日志一起消失，事后无从审计。卸载是破坏性操作，日志必须活过卸载。
# 这里只用脚本自身落盘，不依赖 core / 服务 / 客户端等任何运行时组件。
$logDir = Join-Path $env:ProgramData 'SunMoonLink\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logFile = Join-Path $logDir ("uninstall-$logStamp.log")
# 同一秒内跑两次时不让新日志覆盖旧日志：撞名就加 -2、-3……
if (Test-Path -LiteralPath $logFile) {
  $n = 2
  do {
    $logFile = Join-Path $logDir ("uninstall-$logStamp-$n.log")
    $n++
  } while (Test-Path -LiteralPath $logFile)
}
New-Item -ItemType File -Force -Path $logFile | Out-Null
function Write-TeardownLog([string]$msg) {
  Add-Content -LiteralPath $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8
}
Write-TeardownLog "log file: $logFile"

# 0.3-33：外部程序一律走绝对路径，不再依赖 PATH。
# 现场复现：PATH 不含 System32 的 shell 里启动卸载器，nsExec 里裸写的 sc.exe 会 ENOENT，
# 服务没停、防火墙规则没删、日志没落，但卸载流程照样跑完并显示成功 —— 用户以为卸干净了。
# 这里先把要用的系统程序解析成绝对路径并逐个校验：缺一个就落日志 + 非零退出，一个文件都不删。
# 注意：不是临时补 $env:PATH（那只是把同一个隐患换地方藏），而是直接从 SystemRoot 取路径。
$sys32 = Join-Path $env:SystemRoot 'System32'
function Resolve-SystemExe([string]$name) {
  $p = Join-Path $sys32 $name
  if (-not (Test-Path -LiteralPath $p)) {
    Write-TeardownLog "FATAL: required system program missing: $p"
    Write-TeardownLog "uninstall ABORTED (exit 5): nothing was deleted (service/防火墙/文件都没动). log=$logFile"
    exit 5
  }
  return $p
}
$scExe = Resolve-SystemExe 'sc.exe'
$takeownExe = Resolve-SystemExe 'takeown.exe'
$icaclsExe = Resolve-SystemExe 'icacls.exe'
Write-TeardownLog "tool paths (absolute): sc=$scExe takeown=$takeownExe icacls=$icaclsExe"

# 删除一个文件/目录；被 core 以 LocalSystem 建的密级 ACL 挡住时先接管所有权再删。
# 实测：config\local-auth.token 由 core(LocalSystem) 创建，DACL 只给 BUILTIN\Administrators
# 「读取+同步」，没有 DELETE，管理员直接 Remove-Item 报 Access denied。
# 这里只在删除失败时做 ACL 修正，且只作用于本脚本本来就要删的路径。
function Remove-Hardened([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $true }
  $firstMsg = ''
  try {
    Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
    return $true
  } catch {
    $firstMsg = $_.Exception.Message
  }
  try {
    $isDir = (Get-Item -LiteralPath $path -Force).PSIsContainer
    if ($isDir) { & $takeownExe /F $path /A /R | Out-Null } else { & $takeownExe /F $path /A | Out-Null }
    # 用 Administrators 的固定 SID，避免中英文系统组名差异
    & $icaclsExe $path /grant '*S-1-5-32-544:F' /T /C /Q | Out-Null
    Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
    Write-TeardownLog "removed after ACL fix: $path"
    return $true
  } catch {
    Write-TeardownLog "WARN: remove failed $path : first=$firstMsg second=$($_.Exception.Message)"
    return $false
  }
}

Write-TeardownLog "uninstall begin RemoveConfig=$([bool]$RemoveConfig) InstallDir=$InstallDir"
if ($ModeReason) { Write-TeardownLog "uninstall mode: $ModeReason" }

# ---------- 服务：停 -> 删（逻辑不动，0.1.3-07 验收过） ----------
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc) {
  & $scExe stop $ServiceName | Out-Null
  $stopRc = $LASTEXITCODE
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ((Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status -ne 'Stopped' -and $sw.Elapsed.TotalSeconds -lt 25) { Start-Sleep -Milliseconds 300 }
  & $scExe delete $ServiceName | Out-Null
  $delRc = $LASTEXITCODE
  Start-Sleep -Seconds 1
  Write-TeardownLog "service $ServiceName stopped+deleted (waited=$([int]$sw.Elapsed.TotalSeconds)s stopRc=$stopRc deleteRc=$delRc)"
} else {
  Write-TeardownLog "service $ServiceName not present"
}

# ---------- 防火墙规则（0.3-26：只删安装期记录过的名字，逐条精确等值） ----------
# 名字的唯一来源是 host-setup.ps1 写下的 HKLM\SOFTWARE\SunMoonLink\Firewall\Rules（64 位视图）。
# 不再按「精确名 SunMoonLink / 前缀 SunMoonLink-* / DisplayName 含 Sunshine」这类猜法删：
# 用户自己另装的独立 Sunshine、任何名字带 Sunshine 的规则都不在本程序名下。
$fwKey = 'SOFTWARE\SunMoonLink\Firewall'
$fwKeyLabel = 'HKLM\SOFTWARE\SunMoonLink\Firewall'
$fwSkipMsg = '未找到本程序创建的防火墙规则，已跳过'
$fwRecorded = @()
try {
  # 强制 64 位视图：卸载器可能是 32 位进程（WOW64），默认视图会跑去 WOW6432Node 读空。
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
  $k = $base.OpenSubKey($fwKey, $false)
  if ($k) {
    $raw = $k.GetValue('Rules', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($null -ne $raw) { $fwRecorded = @($raw) | ForEach-Object { [string]$_ } | Where-Object { $_ -ne '' } }
    $k.Close()
  }
  $base.Close()
} catch {
  Write-TeardownLog "WARN: read firewall record failed: $($_.Exception.Message)"
}

if ($fwRecorded.Count -eq 0) {
  # 老版本装的、记录被删的、记录没写成功：不猜、不兜底、不按名字模糊匹配
  Write-TeardownLog ("{0}（没有安装期记录 {1}\Rules，不按名字模糊匹配；系统里其它同名或含 Sunshine 的规则一律保留）" -f $fwSkipMsg, $fwKeyLabel)
} else {
  Write-TeardownLog ("firewall record loaded ({0}): {1}" -f $fwRecorded.Count, ($fwRecorded -join ' | '))
  $allRules = @(Get-NetFirewallRule -ErrorAction SilentlyContinue)
  Write-TeardownLog "firewall enumeration: $($allRules.Count) rules scanned"
  $fwTargets = New-Object System.Collections.ArrayList
  foreach ($n in $fwRecorded) {
    # 精确等值（-ceq），不用 -like、不带通配符
    $hit = @($allRules | Where-Object { [string]$_.DisplayName -ceq $n })
    if ($hit.Count -eq 0) { Write-TeardownLog "recorded rule absent, nothing to delete: '$n'"; continue }
    foreach ($r in $hit) { [void]$fwTargets.Add($r) }
  }
  if ($fwTargets.Count -eq 0) {
    Write-TeardownLog ("{0}（记录里的 {1} 条名字在当前系统里都不存在）" -f $fwSkipMsg, $fwRecorded.Count)
  } else {
    Write-TeardownLog "firewall rules to delete ($($fwTargets.Count)):"
    foreach ($r in $fwTargets) { Write-TeardownLog ("  - DisplayName='{0}' Name={1}" -f $r.DisplayName, $r.Name) }
    foreach ($r in $fwTargets) {
      try {
        Remove-NetFirewallRule -Name $r.Name -ErrorAction Stop
        Write-TeardownLog "deleted firewall rule Name=$($r.Name) DisplayName='$($r.DisplayName)'"
      } catch {
        Write-TeardownLog "WARN: delete firewall rule failed Name=$($r.Name) DisplayName='$($r.DisplayName)': $($_.Exception.Message)"
      }
    }
  }
}

# 记录只用这一次，删完把子键清掉；父键空了也一并清（卸载后不留注册表残渣）
try {
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
  $k = $base.OpenSubKey($fwKey, $true)
  if ($k) {
    $k.Close()
    $base.DeleteSubKeyTree($fwKey, $false)
    Write-TeardownLog "firewall record removed: $fwKeyLabel"
    $parent = $base.OpenSubKey('SOFTWARE\SunMoonLink', $true)
    if ($parent) {
      $empty = ($parent.SubKeyCount -eq 0 -and $parent.ValueCount -eq 0)
      $parent.Close()
      if ($empty) { $base.DeleteSubKeyTree('SOFTWARE\SunMoonLink', $false) }
    }
  }
  $base.Close()
} catch {
  Write-TeardownLog "WARN: remove firewall record failed: $($_.Exception.Message)"
}

# ---------- 配置（0.3-27：保留模式做实 + 残留白名单） ----------
$cfgDir = Join-Path $InstallDir 'config'
$assertFail = 0
$deletedNotes = New-Object System.Collections.ArrayList
$keptNotes = New-Object System.Collections.ArrayList

# 两种模式都删的运行产物：主机本地令牌、启动守卫计数、运行日志、可再生目录。
# 这些和配对无关，留着只是垃圾。
$alwaysDelete = @('local-auth.token', 'startup_guard.json')
$regenDirs = @('telemetry', 'covers', 'crashes', 'logs_archive', 'sparxie', 'components', 'art-metadata')

if ($RemoveConfig) {
  # 彻底删除（默认）：config 整份删掉 —— apps.json / sunshine.conf / apps.json.bak-* /
  # sunshine_state.json / credentials / sunshine.log.* 全清，配对关系作废，重装必须重新配对。
  Write-TeardownLog "RemoveConfig: deleting config + backup (配对凭据一并清除，重装后需重新配对一次)"
  $cfgCount = 0
  if (Test-Path -LiteralPath $cfgDir) { $cfgCount = @(Get-ChildItem -LiteralPath $cfgDir -Force -ErrorAction SilentlyContinue).Count }
  Remove-Hardened $cfgDir | Out-Null
  [void]$deletedNotes.Add("config\ 整份（$cfgCount 项：apps.json、sunshine.conf、apps.json.bak-*、sunshine_state.json、credentials、sunshine.log.*）")
  Remove-Item -LiteralPath (Join-Path $InstallDir 'backup') -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $cfgDir) {
    Write-TeardownLog "ASSERT FAIL: config still present after RemoveConfig: $cfgDir"
    $assertFail = 1
  }
} else {
  # 保留模式（0.3-27）：保住配对关系 ——
  #   sunshine_state.json（主机配对状态 + 信任名单）、credentials（主机身份证书/私钥）、
  #   %LOCALAPPDATA%\SunMoonLink\client.{crt,key,uid}（客户端私钥）都不删，重装后免重新配对；
  #   用户配置 apps.json / sunshine.conf / apps.json.bak-* 也留。
  # 只清运行产物：local-auth.token、startup_guard.json、sunshine.log.*、可再生目录。
  foreach ($c in $alwaysDelete) {
    $p = Join-Path $cfgDir $c
    if (Test-Path -LiteralPath $p) {
      if (Remove-Hardened $p) { Write-TeardownLog "cleaned runtime item: $c"; [void]$deletedNotes.Add($c) }
    }
  }
  foreach ($f in @(Get-ChildItem -LiteralPath $cfgDir -Filter 'sunshine.log.*' -File -Force -ErrorAction SilentlyContinue)) {
    if (Remove-Hardened $f.FullName) { Write-TeardownLog "cleaned runtime log: $($f.Name)"; [void]$deletedNotes.Add($f.Name) }
  }
  foreach ($d in $regenDirs) {
    $p = Join-Path $cfgDir $d
    if (Test-Path -LiteralPath $p) {
      if (Remove-Hardened $p) { Write-TeardownLog "cleaned regenerable config dir: $d"; [void]$deletedNotes.Add("$d\") }
    }
  }
  foreach ($n in @('apps.json', 'apps.json.bak-*', 'sunshine.conf', 'sunshine_state.json', 'credentials', 'fs-app-facts.json')) {
    if (@(Get-ChildItem -LiteralPath $cfgDir -Filter $n -Force -ErrorAction SilentlyContinue).Count -gt 0) {
      [void]$keptNotes.Add($n)
    }
  }
  Write-TeardownLog "kept pairing credentials + user config (reinstall needs no re-pair)"
}

# ---------- 卸载汇总：删了什么 / 留了什么 / 为什么留（0.3-27） ----------
$delText = if ($deletedNotes.Count -gt 0) { $deletedNotes -join ' | ' } else { '(无)' }
$keptText = if ($keptNotes.Count -gt 0) { $keptNotes -join ' | ' } else { '(无：彻底删除模式)' }
Write-TeardownLog "SUMMARY deleted: $delText"
Write-TeardownLog "SUMMARY kept: $keptText"
if ($RemoveConfig) {
  Write-TeardownLog "SUMMARY why: 选了彻底删除（默认），白名单清空、配对凭据一并移除，重装后必须重新配对一次；白名单以外的用户文件不在本脚本删除范围内"
} else {
  Write-TeardownLog "SUMMARY why: 选了保留配置，保留 apps.json / apps.json.bak-* / sunshine.conf / sunshine_state.json（配对状态）/ credentials（主机身份证书）；客户端私钥同留，重装免重新配对；只清运行产物（令牌、启动守卫、sunshine.log.*、可再生目录）；白名单以外一律不动"
}

# ---------- 本机（客户端）身份与 Electron 缓存 ----------
# 卸载进程是安装器提权的那个会话，这里按当前会话用户处理；若跑在 SYSTEM 下（无用户上下文）
# 就直接跳过，绝不盲删 systemprofile 之类的位置。
$profileUser = [string]$env:USERNAME
$appDataRaw = [string]$env:APPDATA
if ($profileUser -and $appDataRaw -and $appDataRaw -notlike '*\systemprofile*' -and $profileUser -ne 'SYSTEM') {
  # 1) 客户端私钥：%LOCALAPPDATA%\SunMoonLink\{client.crt,client.key,client.uid}
  #    0.3-27：彻底删除模式才删；保留模式保住（否则重装要重新配对）
  $localDir = Join-Path $env:LOCALAPPDATA 'SunMoonLink'
  if ($RemoveConfig) {
    foreach ($f in @('client.crt', 'client.key', 'client.uid')) {
      $p = Join-Path $localDir $f
      if (Test-Path -LiteralPath $p) {
        try {
          Remove-Item -LiteralPath $p -Force -ErrorAction Stop
          Write-TeardownLog "cleaned client identity file: $p"
        } catch {
          Write-TeardownLog "WARN: clean client identity failed $p : $($_.Exception.Message)"
        }
      }
    }
    if ((Test-Path -LiteralPath $localDir) -and @(Get-ChildItem -LiteralPath $localDir -Force).Count -eq 0) {
      Remove-Item -LiteralPath $localDir -Force -ErrorAction SilentlyContinue
      Write-TeardownLog "removed empty client dir: $localDir"
    }
  } else {
    $keptId = @()
    foreach ($f in @('client.crt', 'client.key', 'client.uid')) {
      if (Test-Path -LiteralPath (Join-Path $localDir $f)) { $keptId += $f }
    }
    if ($keptId.Count -gt 0) {
      Write-TeardownLog ("kept client identity files (reinstall needs no re-pair): " + ($keptId -join ', '))
    }
  }

  # 2) %APPDATA%\SunMoonLink 按设计保留 config.json 等用户配置，
  #    只清 Electron 运行期缓存的 0 字节锁文件与空目录（审计第 9 条）。
  $appDataDir = Join-Path $env:APPDATA 'SunMoonLink'
  function Clear-AppDataCache([string]$dir) {
    $cacheDirs = @(
      'Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'DawnCache', 'DawnGraphiteCache',
      'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'blob_storage', 'Session Storage',
      'Local Storage', 'Network', 'IndexedDB', 'Service Worker', 'Extension State', 'Shared Dictionary'
    )
    $removedZero = 0
    $removedEmpty = 0
    foreach ($n in $cacheDirs) {
      $p = Join-Path $dir $n
      if (-not (Test-Path -LiteralPath $p)) { continue }
      # 0 字节文件（lockfile / LOCK / 空的 .log、db-journal）
      foreach ($item in @(Get-ChildItem -LiteralPath $p -Recurse -File -Force -ErrorAction SilentlyContinue)) {
        if ($item.Length -eq 0) {
          try { Remove-Item -LiteralPath $item.FullName -Force -ErrorAction Stop; $removedZero++ } catch { }
        }
      }
      # 自底向上删空目录
      $dirs = @(Get-ChildItem -LiteralPath $p -Recurse -Directory -Force -ErrorAction SilentlyContinue) |
        Sort-Object { $_.FullName.Length } -Descending
      foreach ($d in $dirs) {
        if (@(Get-ChildItem -LiteralPath $d.FullName -Force -ErrorAction SilentlyContinue).Count -eq 0) {
          try { Remove-Item -LiteralPath $d.FullName -Force -ErrorAction Stop; $removedEmpty++ } catch { }
        }
      }
      if (@(Get-ChildItem -LiteralPath $p -Force -ErrorAction SilentlyContinue).Count -eq 0) {
        try { Remove-Item -LiteralPath $p -Force -ErrorAction Stop; $removedEmpty++ } catch { }
      }
    }
    # 根目录下的 0 字节文件（lockfile 之类）
    foreach ($item in @(Get-ChildItem -LiteralPath $dir -File -Force -ErrorAction SilentlyContinue)) {
      if ($item.Length -eq 0) {
        try { Remove-Item -LiteralPath $item.FullName -Force -ErrorAction Stop; $removedZero++ } catch { }
      }
    }
    return "zero-byte removed=$removedZero empty dirs removed=$removedEmpty"
  }
  if (Test-Path -LiteralPath $appDataDir) {
    Write-TeardownLog ("appdata cache cleanup pass1: " + (Clear-AppDataCache $appDataDir) + " (user config kept)")
  }
} else {
  Write-TeardownLog "skip user-profile cleanup: no usable user context (user='$profileUser' appdata='$appDataRaw')"
}

# ---------- 断言：清理过的路径必须不存在（审计第 9 条要求） ----------
function Assert-Gone([string]$path, [string]$label) {
  if (-not (Test-Path -LiteralPath $path)) {
    Write-TeardownLog "ASSERT ok: $label absent"
    return 0
  }
  # 服务刚停时常有短暂句柄占用，重试一次（含 ACL 修正）再判失败
  Start-Sleep -Milliseconds 800
  Remove-Hardened $path | Out-Null
  if (Test-Path -LiteralPath $path) {
    Write-TeardownLog "ASSERT FAIL: $label still present: $path"
    return 1
  }
  Write-TeardownLog "ASSERT ok: $label absent (after retry)"
  return 0
}

if ($RemoveConfig) {
  $assertFail += Assert-Gone $cfgDir 'config dir'
} else {
  # 0.3-27 保留模式：断言只覆盖「运行产物必须清掉」，凭据/用户配置是故意留下的
  $assertTargets = @(
    @{ Path = (Join-Path $cfgDir 'local-auth.token'); Label = 'config\local-auth.token' },
    @{ Path = (Join-Path $cfgDir 'startup_guard.json'); Label = 'config\startup_guard.json' },
    @{ Path = (Join-Path $cfgDir 'sparxie'); Label = 'config\sparxie (posters/tmp)' },
    @{ Path = (Join-Path $cfgDir 'components'); Label = 'config\components' }
  )
  foreach ($t in $assertTargets) { $assertFail += Assert-Gone $t.Path $t.Label }
  foreach ($f in @(Get-ChildItem -LiteralPath $cfgDir -Filter 'sunshine.log.*' -File -Force -ErrorAction SilentlyContinue)) {
    $assertFail += Assert-Gone $f.FullName ("config\" + $f.Name)
  }
}

if ($profileUser -and $appDataRaw -and $appDataRaw -notlike '*\systemprofile*' -and $profileUser -ne 'SYSTEM') {
  # 0.3-27：客户端私钥只在彻底删除模式下断言「必须没了」；保留模式是故意留着的
  if ($RemoveConfig) {
    $clientKey = Join-Path (Join-Path $env:LOCALAPPDATA 'SunMoonLink') 'client.key'
    $assertFail += Assert-Gone $clientKey '%LOCALAPPDATA%\SunMoonLink\client.key'
  }

  # %APPDATA%：缓存目录里不应再有 0 字节文件，也不应留下空目录
  $appDataDir = Join-Path $env:APPDATA 'SunMoonLink'
  if (Test-Path -LiteralPath $appDataDir) {
    # 第二遍再清一次：第一遍之后若有残留，多半是还在跑的客户端刚重建的锁文件
    Write-TeardownLog ("appdata cache cleanup pass2: " + (Clear-AppDataCache $appDataDir))

    $leftZero = @(Get-ChildItem -LiteralPath $appDataDir -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Length -eq 0 })
    $leftEmpty = @(Get-ChildItem -LiteralPath $appDataDir -Recurse -Directory -Force -ErrorAction SilentlyContinue |
      Where-Object { @(Get-ChildItem -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue).Count -eq 0 })
    $appRunning = @(Get-Process SunMoonLink -ErrorAction SilentlyContinue).Count -gt 0
    if ($leftZero.Count -gt 0 -or $leftEmpty.Count -gt 0) {
      if ($appRunning) {
        # 正常卸载流程里客户端已被 taskkill 掉，这时还剩就是真残留；客户端还在跑则是它自己重建的
        Write-TeardownLog "ASSERT WARN: %APPDATA% leftovers zero-byte=$($leftZero.Count) empty-dir=$($leftEmpty.Count) but client is running (recreated after cleanup), not counted as failure"
      } else {
        Write-TeardownLog "ASSERT FAIL: %APPDATA% leftovers zero-byte=$($leftZero.Count) empty-dir=$($leftEmpty.Count) and no client running"
        foreach ($z in $leftZero) { Write-TeardownLog "  zero-byte: $($z.FullName)" }
        foreach ($e in $leftEmpty) { Write-TeardownLog "  empty-dir: $($e.FullName)" }
        $assertFail += 1
      }
    } else {
      Write-TeardownLog "ASSERT ok: %APPDATA%\SunMoonLink has no zero-byte files / empty dirs"
    }
  }
}

Remove-Item -LiteralPath 'HKCU:\Software\SunMoonLink' -Recurse -Force -ErrorAction SilentlyContinue
if ($assertFail -gt 0) {
  Write-TeardownLog "uninstall done WITH $assertFail assertion failure(s)"
  exit 4
}
if (Test-Path -LiteralPath $logFile) { Write-TeardownLog "uninstall done (all assertions ok) log=$logFile" }
exit 0
