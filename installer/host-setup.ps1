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

$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing) {
  Write-Log "existing service: status=$($existing.Status)"
  & reg.exe export "HKLM\SYSTEM\CurrentControlSet\Services\$ServiceName" "$backupDir\SunshineService-before.reg" /y | Out-Null
  Write-Log "reg export rc=$LASTEXITCODE"
  & sc.exe qc $ServiceName 2>&1 | Out-File -LiteralPath "$backupDir\SunshineService-before-qc.txt" -Encoding UTF8
  if ($existing.Status -ne 'Stopped') {
    & sc.exe stop $ServiceName | Out-Null
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ((Get-Service -Name $ServiceName).Status -ne 'Stopped' -and $sw.Elapsed.TotalSeconds -lt 25) { Start-Sleep -Milliseconds 300 }
    Write-Log "stop rc=$LASTEXITCODE waited=$([int]$sw.Elapsed.TotalSeconds)s status=$((Get-Service -Name $ServiceName).Status)"
  }
  & sc.exe config $ServiceName binPath= ('"' + $svcExe + '"') start= auto obj= LocalSystem | Out-Null
  Write-Log "sc config rc=$LASTEXITCODE"
} else {
  & sc.exe create $ServiceName binPath= ('"' + $svcExe + '"') start= auto obj= LocalSystem DisplayName= 'Sunshine Service' | Out-Null
  Write-Log "sc create rc=$LASTEXITCODE"
  & sc.exe description $ServiceName 'SunMoonLink host service (Sunshine-Foundation core)' | Out-Null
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

# 配置必须在服务第一次启动前铺好：core 首次运行会往 apps.json 注入 Big Screen
$cfgDir = Join-Path $InstallDir 'config'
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

for ($i = 1; $i -le 2; $i++) {
  & sc.exe start $ServiceName | Out-Null
  if ($LASTEXITCODE -eq 0) { break }
  Write-Log "start attempt $i rc=$LASTEXITCODE, retry after 4s"
  Start-Sleep -Seconds 4
}
Write-Log "sc start final rc=$LASTEXITCODE"

foreach ($r in @('SunMoonLink Core (TCP)', 'SunMoonLink Core (UDP)')) {
  & netsh.exe advfirewall firewall delete rule name="$r" | Out-Null
}
& netsh.exe advfirewall firewall add rule name="SunMoonLink Core (TCP)" dir=in action=allow protocol=TCP localport=47984,47989,47990,48010 profile=any | Out-Null
Write-Log "fw tcp rc=$LASTEXITCODE"
& netsh.exe advfirewall firewall add rule name="SunMoonLink Core (UDP)" dir=in action=allow protocol=UDP localport=47998-48000 profile=any | Out-Null
Write-Log "fw udp rc=$LASTEXITCODE"

$finalStatus = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
$finalPath = (Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName" -ErrorAction SilentlyContinue).ImagePath
Write-Log "final: status=$finalStatus imagePath=$finalPath"
if ($finalStatus -ne 'Running') { exit 3 }
exit 0