param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ServiceName = 'SunshineService',
  [switch]$RemoveConfig
)

# 卸载：停服务 -> 删服务 -> 删防火墙 -> 按选择删配置 -> 清本机身份与缓存 -> 断言
# 0.1.3-06：防火墙按三类匹配（精确名 SunMoonLink / 前缀 SunMoonLink-* /
#           DisplayName=Sunshine 且 ApplicationFilter.Program 指向本项目），
#           另保留 host-setup 自建的 SunMoonLink Core (TCP)/(UDP) 端口规则；
#           删前把清单写进 install-log.txt。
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
$backupDir = Join-Path $InstallDir 'backup'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$logFile = Join-Path $backupDir 'install-log.txt'
function Write-TeardownLog([string]$msg) {
  Add-Content -LiteralPath $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8
}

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
    if ($isDir) { & takeown.exe /F $path /A /R | Out-Null } else { & takeown.exe /F $path /A | Out-Null }
    # 用 Administrators 的固定 SID，避免中英文系统组名差异
    & icacls.exe $path /grant '*S-1-5-32-544:F' /T /C /Q | Out-Null
    Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
    Write-TeardownLog "removed after ACL fix: $path"
    return $true
  } catch {
    Write-TeardownLog "WARN: remove failed $path : first=$firstMsg second=$($_.Exception.Message)"
    return $false
  }
}

Write-TeardownLog "uninstall begin RemoveConfig=$([bool]$RemoveConfig) InstallDir=$InstallDir"

# ---------- 服务：停 -> 删（逻辑不动，0.1.3-07 验收过） ----------
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc) {
  & sc.exe stop $ServiceName | Out-Null
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ((Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status -ne 'Stopped' -and $sw.Elapsed.TotalSeconds -lt 25) { Start-Sleep -Milliseconds 300 }
  & sc.exe delete $ServiceName | Out-Null
  Start-Sleep -Seconds 1
  Write-TeardownLog "service $ServiceName stopped+deleted (waited=$([int]$sw.Elapsed.TotalSeconds)s)"
} else {
  Write-TeardownLog "service $ServiceName not present"
}

# ---------- 防火墙规则 ----------
# 候选：
#   ① 精确 DisplayName = SunMoonLink
#   ② 前缀 DisplayName -like 'SunMoonLink-*'（Electron/核心自建的随机端口规则，如 SunMoonLink-49731-49734）
#   ③ DisplayName = Sunshine 且 Program 路径指向本项目目录（二次确认，防误删用户自建 Sunshine 规则）
#   ④ host-setup 用 netsh 建的 SunMoonLink Core (TCP)/(UDP)（名字不带连字符，单独点名，保留旧行为）
$fwTargets = New-Object System.Collections.ArrayList
try {
  $allRules = @(Get-NetFirewallRule -ErrorAction SilentlyContinue)
  Write-TeardownLog "firewall enumeration: $($allRules.Count) rules scanned"
  foreach ($r in $allRules) {
    $dn = [string]$r.DisplayName
    $prog = ''
    $reason = ''
    if ($dn -eq 'SunMoonLink') {
      $reason = 'exact-name'
    } elseif ($dn -like 'SunMoonLink-*') {
      $reason = 'prefix-SunMoonLink-*'
    } elseif ($dn -eq 'SunMoonLink Core (TCP)' -or $dn -eq 'SunMoonLink Core (UDP)') {
      $reason = 'core-port'
    } elseif ($dn -eq 'Sunshine') {
      # 第三类必须按 Program 路径二次确认；读不到 Program 或不指向本项目就跳过，绝不按名字盲删
      try {
        $prog = [string](Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $r -ErrorAction SilentlyContinue).Program
      } catch { $prog = '' }
      if ($prog -and $prog -like '*SunMoonLink*') {
        $reason = "sunshine-program:$prog"
      } else {
        Write-TeardownLog "skip Sunshine rule (Program not under SunMoonLink, keep user/base rule): Name=$($r.Name) Program='$prog'"
        continue
      }
    }
    if ($reason) {
      [void]$fwTargets.Add([pscustomobject]@{ Rule = $r; Reason = $reason; Program = $prog })
    }
  }
} catch {
  Write-TeardownLog "WARN: enumerate firewall rules failed: $($_.Exception.Message)"
}

if ($fwTargets.Count -gt 0) {
  Write-TeardownLog "firewall rules to delete ($($fwTargets.Count)):"
  foreach ($t in $fwTargets) {
    $p = $t.Program
    if (-not $p) {
      try { $p = [string](Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $t.Rule -ErrorAction SilentlyContinue).Program } catch { $p = '' }
    }
    Write-TeardownLog ("  - [{0}] DisplayName='{1}' Name={2} Program='{3}'" -f $t.Reason, $t.Rule.DisplayName, $t.Rule.Name, $p)
  }
  foreach ($t in $fwTargets) {
    try {
      Remove-NetFirewallRule -Name $t.Rule.Name -ErrorAction Stop
      Write-TeardownLog "deleted firewall rule Name=$($t.Rule.Name) DisplayName='$($t.Rule.DisplayName)'"
    } catch {
      Write-TeardownLog "WARN: delete firewall rule failed Name=$($t.Rule.Name) DisplayName='$($t.Rule.DisplayName)': $($_.Exception.Message)"
    }
  }
} else {
  Write-TeardownLog "firewall rules to delete: none"
}

# ---------- 配置 ----------
$cfgDir = Join-Path $InstallDir 'config'
$assertFail = 0

if ($RemoveConfig) {
  # 不保留配置：整份 config + backup 删掉，行为与旧版一致（日志要在删 backup 之前写）
  Write-TeardownLog "RemoveConfig: deleting config + backup"
  Remove-Hardened $cfgDir | Out-Null
  Remove-Item -LiteralPath (Join-Path $InstallDir 'backup') -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $cfgDir) {
    Write-TeardownLog "ASSERT FAIL: config still present after RemoveConfig: $cfgDir"
    $assertFail = 1
  }
} else {
  # 0.2-28：凭据类一律不保留（审计第 7 条）。无论保留配置与否都删。
  $credItems = @(
    'credentials',       # host cacert.pem + cakey.pem（主机身份证书与私钥）
    'local-auth.token',  # 本机登录/本地配对令牌，core 每次启动轮换，删掉不影响重装
    'sunshine_state.json', # 主机 uniqueid + 已配对设备信任名单 + 配对口令哈希
    'startup_guard.json'   # 启动守卫计数
  )
  foreach ($c in $credItems) {
    $p = Join-Path $cfgDir $c
    if (Test-Path -LiteralPath $p) {
      if (Remove-Hardened $p) { Write-TeardownLog "cleaned credential item: $c" }
    }
  }

  # 可再生目录：运行期随时能重建的下载物/缓存/日志（审计第 6 条 posters、第 9 条空目录）
  foreach ($d in @('telemetry', 'covers', 'crashes', 'logs_archive', 'sparxie', 'components', 'art-metadata')) {
    $p = Join-Path $cfgDir $d
    if (Test-Path -LiteralPath $p) {
      if (Remove-Hardened $p) { Write-TeardownLog "cleaned regenerable config dir: $d" }
    }
  }
  Write-TeardownLog "kept user config only: apps.json / sunshine.conf (and any other non-listed files)"
}

# ---------- 本机（客户端）身份与 Electron 缓存 ----------
# 卸载进程是安装器提权的那个会话，这里按当前会话用户处理；若跑在 SYSTEM 下（无用户上下文）
# 就直接跳过，绝不盲删 systemprofile 之类的位置。
$profileUser = [string]$env:USERNAME
$appDataRaw = [string]$env:APPDATA
if ($profileUser -and $appDataRaw -and $appDataRaw -notlike '*\systemprofile*' -and $profileUser -ne 'SYSTEM') {
  # 1) 客户端私钥：%LOCALAPPDATA%\SunMoonLink\{client.crt,client.key,client.uid}
  $localDir = Join-Path $env:LOCALAPPDATA 'SunMoonLink'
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
  $assertTargets = @(
    @{ Path = (Join-Path $cfgDir 'credentials'); Label = 'config\credentials' },
    @{ Path = (Join-Path $cfgDir 'local-auth.token'); Label = 'config\local-auth.token' },
    @{ Path = (Join-Path $cfgDir 'sunshine_state.json'); Label = 'config\sunshine_state.json' },
    @{ Path = (Join-Path $cfgDir 'sparxie'); Label = 'config\sparxie (posters/tmp)' },
    @{ Path = (Join-Path $cfgDir 'components'); Label = 'config\components' }
  )
  foreach ($t in $assertTargets) { $assertFail += Assert-Gone $t.Path $t.Label }
}

if ($profileUser -and $appDataRaw -and $appDataRaw -notlike '*\systemprofile*' -and $profileUser -ne 'SYSTEM') {
  $clientKey = Join-Path (Join-Path $env:LOCALAPPDATA 'SunMoonLink') 'client.key'
  $assertFail += Assert-Gone $clientKey '%LOCALAPPDATA%\SunMoonLink\client.key'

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
if (Test-Path -LiteralPath $backupDir) { Write-TeardownLog "uninstall done (all assertions ok)" }
exit 0
