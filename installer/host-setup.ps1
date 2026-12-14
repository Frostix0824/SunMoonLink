param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ServiceName = 'SunshineService'
)

# SunMoonLink core 服务安装：备份现有服务 -> 改指向/新建 -> 铺配置 -> 起服务 -> 防火墙
# 全部系统改动集中在这一个脚本里，安装器只负责调它一次（同一个提权进程）

$ErrorActionPreference = 'Continue'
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
function Resolve-SystemExe([string]$name) {
  $p = Join-Path $sys32 $name
  if (-not (Test-Path -LiteralPath $p)) {
    Write-Log "FATAL: required system program missing: $p"
    Write-Log "install ABORTED (exit 3): cannot run $name; nothing further was changed. log=$logFile"
    exit 3
  }
  return $p
}
$scExe = Resolve-SystemExe 'sc.exe'
$netshExe = Resolve-SystemExe 'netsh.exe'
$regExe = Resolve-SystemExe 'reg.exe'
Write-Log "tool paths (absolute): sc=$scExe netsh=$netshExe reg=$regExe"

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
    Set-Content -LiteralPath $conf -Value $raw -Encoding UTF8 -NoNewline
  } else {
    Set-Content -LiteralPath $conf -Value ($line + "`r`n") -Encoding UTF8
  }
  Write-Log "sml_client_cert set to $certPath"
} catch {
  Write-Log "WARN: set sml_client_cert failed: $($_.Exception.Message)"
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
& $netshExe advfirewall firewall add rule name="SunMoonLink Core (TCP)" dir=in action=allow protocol=TCP localport=47984,47989,47990,48010 profile=any | Out-Null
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

# 0.2-08：服务包装层 tools\sunshinesvc.exe（上游预编译，我们不构建它）每次服务启动都会往
# config\telemetry\service_lifecycle.jsonl 追加本地生命周期记录（只有时间戳/PID/退出码/耗时等数字和固定词，
# 不含账号、设备名、路径或指纹；该进程无网络代码，gated core 遥测线程不启动、不读不发）。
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

$finalStatus = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
$finalPath = (Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName" -ErrorAction SilentlyContinue).ImagePath
Write-Log "final: status=$finalStatus imagePath=$finalPath"
if ($finalStatus -ne 'Running') { exit 3 }
exit 0