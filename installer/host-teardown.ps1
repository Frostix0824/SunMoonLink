param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ServiceName = 'SunshineService',
  [switch]$RemoveConfig
)

# 卸载：停服务 -> 删服务 -> 删防火墙 -> 按选择删配置
# 0.1.3-06：防火墙按三类匹配（精确名 SunMoonLink / 前缀 SunMoonLink-* /
#           DisplayName=Sunshine 且 ApplicationFilter.Program 指向本项目），
#           另保留 host-setup 自建的 SunMoonLink Core (TCP)/(UDP) 端口规则；
#           删前把清单写进 install-log.txt。
# 保留配置时只清可再生目录（telemetry/covers/crashes/logs_archive），
# credentials、sunshine_state.json、apps.json、sunshine.conf、local-auth.token 不动。
$ErrorActionPreference = 'Continue'
$backupDir = Join-Path $InstallDir 'backup'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$logFile = Join-Path $backupDir 'install-log.txt'
function Write-TeardownLog([string]$msg) {
  Add-Content -LiteralPath $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8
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
if ($RemoveConfig) {
  # 不保留配置：整份 config + backup 删掉，行为与旧版一致（日志要在删 backup 之前写）
  Write-TeardownLog "RemoveConfig: deleting config + backup"
  Remove-Item -LiteralPath (Join-Path $InstallDir 'config') -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $InstallDir 'backup') -Recurse -Force -ErrorAction SilentlyContinue
} else {
  # 保留配置：只清可再生目录；身份/配置文件（credentials、sunshine_state.json、apps.json、sunshine.conf、local-auth.token）不动
  $cfgDir = Join-Path $InstallDir 'config'
  foreach ($d in @('telemetry', 'covers', 'crashes', 'logs_archive')) {
    $p = Join-Path $cfgDir $d
    if (Test-Path -LiteralPath $p) {
      try {
        Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop
        Write-TeardownLog "cleaned regenerable config dir: $d"
      } catch {
        Write-TeardownLog "WARN: clean config dir failed $d : $($_.Exception.Message)"
      }
    }
  }
}

Remove-Item -LiteralPath 'HKCU:\Software\SunMoonLink' -Recurse -Force -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath $backupDir) { Write-TeardownLog "uninstall done" }
exit 0
