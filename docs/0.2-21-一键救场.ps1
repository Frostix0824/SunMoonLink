# 0.2-21 一键救场：清 0MB 残留 + 重启服务 + 打印进程基线
#
# 用法（先看一眼，再执行）：
#   powershell -ExecutionPolicy Bypass -File 0.2-21-一键救场.ps1            # 只体检，不动任何东西
#   powershell -ExecutionPolicy Bypass -File 0.2-21-一键救场.ps1 -Execute   # 真清残留并重启服务
#
# 判定基线（服务模式）：
#   正常 = sunshinesvc.exe 1 个 + Sunshine.exe 1 个（会话进程），两个都占 47984/47989/47990。
#   异常 = 多出若干个 WorkingSet ≈ 0 MB 的 Sunshine.exe，且它们的父进程已退出、不占端口。
#          这些残留不会自己消失，也不会占端口，但会让"数进程"这类排查彻底失真。
#
# 安全边界：
#   · 只 kill 满足「WorkingSet < 2 MB」且「父进程已不存在」的 Sunshine.exe；正在服务的进程父进程是
#     sunshinesvc.exe，永远落在保护范围外。
#   · 服务停止用 Stop-Service（不是 kill），启动用 Start-Service，走的是官方服务模型。
#   · 本脚本不碰 config、不碰证书、不碰 state 文件。

[CmdletBinding()]
param(
  [switch]$Execute,
  [string]$ServiceName = 'SunshineService'
)

$ErrorActionPreference = 'Stop'

function Get-SunshineSnapshot {
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  $procs = @(Get-Process -Name sunshine -ErrorAction SilentlyContinue | ForEach-Object {
      $p = $_
      $parentId = $null
      try { $parentId = (Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)" -ErrorAction Stop).ParentProcessId } catch { }
      $parentAlive = $false
      if ($parentId) {
        $parentAlive = [bool](Get-Process -Id $parentId -ErrorAction SilentlyContinue)
      }
      [pscustomobject]@{
        Id          = $p.Id
        WorkingSet  = $p.WorkingSet64
        ParentId    = $parentId
        ParentAlive = $parentAlive
        Residual    = ($p.WorkingSet64 -lt 2MB) -and (-not $parentAlive)
      }
    })
  $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
      Where-Object { $_.LocalPort -in 47984, 47989, 47990 } |
      Select-Object LocalPort, OwningProcess)
  [pscustomobject]@{ Service = $svc; Processes = $procs; Listeners = $listeners }
}

function Show-Snapshot($snap) {
  "服务 $ServiceName : $(if ($snap.Service) { $snap.Service.Status } else { '未安装' })"
  if ($snap.Processes.Count) {
    $snap.Processes | Select-Object Id, @{ n = 'WorkingSetMB'; e = { [math]::Round($_.WorkingSet / 1MB, 2) } },
    ParentId, ParentAlive, Residual | Format-Table -AutoSize | Out-String | Write-Host
  }
  else {
    Write-Host '没有 Sunshine.exe 在跑。'
  }
  if ($snap.Listeners.Count) {
    $snap.Listeners | Format-Table -AutoSize | Out-String | Write-Host
  }
  $residualCount = @($snap.Processes | Where-Object { $_.Residual }).Count
  "进程数基线：Sunshine.exe 共 $(@($snap.Processes).Count) 个，其中 0MB 残留 $residualCount 个（正常应为 1 个会话进程 + 0 个残留）"
}

Write-Host '=== 体检 ===' -ForegroundColor Cyan
$before = Get-SunshineSnapshot
Show-Snapshot $before

$residual = @($before.Processes | Where-Object { $_.Residual })
if (-not $Execute) {
  if ($residual.Count) {
    Write-Host "发现 $($residual.Count) 个 0MB 残留：$($residual.Id -join ', ')。加 -Execute 才会清理并重启服务。" -ForegroundColor Yellow
  }
  else {
    Write-Host '没有 0MB 残留，无需处理。' -ForegroundColor Green
  }
  return
}

if ($residual.Count) {
  Write-Host "=== 清理 $($residual.Count) 个 0MB 残留 ===" -ForegroundColor Cyan
  foreach ($p in $residual) {
    try {
      Stop-Process -Id $p.Id -Force -ErrorAction Stop
      "已结束残留 PID $($p.Id)"
    }
    catch {
      "PID $($p.Id) 结束失败：$($_.Exception.Message)"
    }
  }
}

Write-Host '=== 重启服务 ===' -ForegroundColor Cyan
if ($before.Service -and $before.Service.Status -eq 'Running') {
  Stop-Service -Name $ServiceName -Force
  Start-Sleep -Seconds 2
}
Start-Service -Name $ServiceName
Start-Sleep -Seconds 4

$after = Get-SunshineSnapshot
Show-Snapshot $after

$log = 'C:\Program Files\SunMoonLink\config\sunshine.log'
if (Test-Path $log) {
  Write-Host '=== 日志尾部（应有 SMLTick 每秒一条，紧接着的 3 行）===' -ForegroundColor Cyan
  Get-Content -LiteralPath $log -Tail 6
}
Get-Service -Name $ServiceName | Format-Table Name, Status -AutoSize | Out-String | Write-Host