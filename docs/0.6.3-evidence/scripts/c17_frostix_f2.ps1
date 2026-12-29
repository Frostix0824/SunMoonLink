# 0.6.3-C1.7 验证 f 的端到端补测：用真实卸载器（Uninstall SunMoonLink.exe /S，静默=保留配置路径）
#   在 FROSTIX 运行一次完整卸载，确认卸载器 ExitCode 0、程序目录只剩保留的 config、VDD 设备/驱动包/证书/设置目录全清、
#   记录键消失、屏数不变。卸载器读的是 $INSTDIR\resources\host-teardown.ps1，先把新 C1.7 脚本放进去。
# 输出：docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_f2_uninstaller.txt
$ErrorActionPreference = 'Continue'
$wd = 'C:\Users\26736\c17-verify'
$repo = 'D:\dev\SunMoonLink'
$instDir = 'C:\Program Files\SunMoonLink'
$out = Join-Path $repo 'docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_f2_uninstaller.txt'
$log = New-Object System.Collections.ArrayList
function L([string]$s) { [void]$log.Add($s); Write-Output $s }

L ("host={0} time={1}" -f $env:COMPUTERNAME, (Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz'))
$dst = Join-Path $instDir 'resources\host-teardown.ps1'
Copy-Item -LiteralPath (Join-Path $repo 'installer\host-teardown.ps1') -Destination $dst -Force
L ("deployed new teardown: len={0} sha256={1}" -f (Get-Item -LiteralPath $dst).Length, (Get-FileHash -Algorithm SHA256 -LiteralPath $dst).Hash)
$un = Join-Path $instDir 'Uninstall SunMoonLink.exe'
L ("uninstaller exists={0} size={1}" -f (Test-Path -LiteralPath $un), (Get-Item -LiteralPath $un).Size)
L ("before: services=" + (@(Get-Service SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name)=$($_.Status)" }) -join ' ') + " vdd_record=" + (Test-Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd') + " screens=" + @([System.Windows.Forms.Screen]::AllScreens).Count)

# 先把托盘里驻留的客户端停掉（正常用户在卸载前会关掉它；不杀进程的话卸载器删文件会被占住）
Get-Process SunMoonLink -ErrorAction SilentlyContinue | ForEach-Object { L ("stopping client pid={0}" -f $_.Id); try { $_.Kill() } catch { } }
Start-Sleep -Seconds 2

$logsDir = Join-Path $env:ProgramData 'SunMoonLink\logs'
$beforeLogs = @(Get-ChildItem -LiteralPath $logsDir -Filter 'uninstall-*.log' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$sw = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process -FilePath $un -ArgumentList '/S' -PassThru
# NSIS 卸载器静默运行时会把自身拷到临时目录异步执行，启动进程会立刻返回；这里轮询等真正的卸载跑完
$newLogs = @()
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Milliseconds 1000
  $newLogs = @(Get-ChildItem -LiteralPath $logsDir -Filter 'uninstall-*.log' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName } | Where-Object { $beforeLogs -notcontains $_ } | Sort-Object { (Get-Item $_).LastWriteTime } -Descending)
  if ($newLogs.Count -gt 0) {
    $txt = Get-Content -LiteralPath $newLogs[0] -Encoding UTF8 -ErrorAction SilentlyContinue
    if ($txt | Where-Object { $_ -match 'uninstall done' }) { break }
  }
}
L ("uninstaller launcher exited={0} exitcode={1} elapsed={2}s (waited for async uninstall to finish)" -f $p.HasExited, $(if ($p.HasExited) { $p.ExitCode } else { 'n/a' }), [int]$sw.Elapsed.TotalSeconds)
Start-Sleep -Seconds 3
$left = @(Get-Process 'Uninstall SunMoonLink','Au_.exe' -ErrorAction SilentlyContinue)
L ("uninstaller processes still running={0}" -f $left.Count)
if ($newLogs.Count -gt 0) {
  L ("teardown_log={0}" -f $newLogs[0])
  Copy-Item -LiteralPath $newLogs[0] -Destination (Join-Path $wd 'c17_frostix_f2_uninstall.log') -Force
  Copy-Item -LiteralPath $newLogs[0] -Destination (Join-Path $repo 'docs\0.6.3-evidence\logs\0.6.3-C1.7_frostix_f2_uninstall.log') -Force
  L "--- teardown log (vdd/ASSERT/mode/done lines) ---"
  foreach ($ln in (Get-Content -LiteralPath $newLogs[0] -Encoding UTF8)) { if ($ln -match 'vdd|ASSERT|uninstall done|uninstall begin|uninstall mode') { L $ln } }
} else { L "NO NEW UNINSTALL LOG FOUND" }

L "--- after ---"
L ("install_dir_exists={0}" -f (Test-Path -LiteralPath $instDir))
if (Test-Path -LiteralPath $instDir) { foreach ($i in @(Get-ChildItem -LiteralPath $instDir -Recurse -Force -Depth 2 -ErrorAction SilentlyContinue)) { L ("  " + $i.FullName.Substring($instDir.Length)) } }
L ("reg_vdd_present={0}" -f (Test-Path 'HKLM:\SOFTWARE\SunMoonLink\Vdd'))
$pnp = Get-PnpDevice -InstanceId 'ROOT\DISPLAY\0002' -ErrorAction SilentlyContinue
L ("device_0002: " + $(if ($pnp) { "present status=$($pnp.Status)" } else { 'ABSENT' }))
L ("oem83_inf_exists={0}" -f (Test-Path -LiteralPath "$env:SystemRoot\INF\oem83.inf"))
$tp = @(Get-ChildItem Cert:\LocalMachine\TrustedPublisher)
L ("trustedpub_count={0} 7A2146_present={1} 4EFC31_present={2}" -f $tp.Count, (@($tp | Where-Object Thumbprint -eq '7A2146EDB29E2EAD64AFBE7CEAD0B6085D437A32').Count -gt 0), (@($tp | Where-Object Thumbprint -eq '4EFC31460C619ECAE59C1BCE2C008036D94C84B8').Count -gt 0))
L ("settings_dir_exists={0}" -f (Test-Path -LiteralPath 'C:\VirtualDisplayDriver'))
$scr = @([System.Windows.Forms.Screen]::AllScreens)
L ("screens_count={0}" -f $scr.Count)
foreach ($s in $scr) { L ("screen={0} bounds=({1},{2}) {3}x{4} primary={5}" -f $s.DeviceName, $s.Bounds.X, $s.Bounds.Y, $s.Bounds.Width, $s.Bounds.Height, $s.Primary) }
L ("services=" + (@(Get-Service SunshineService,SMLVddAssistant -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name)=$($_.Status)" }) -join ' '))
L ("key HKLM\SOFTWARE\SunMoonLink exists={0}" -f (Test-Path 'HKLM:\SOFTWARE\SunMoonLink'))

$log | Out-File -LiteralPath $out -Encoding utf8