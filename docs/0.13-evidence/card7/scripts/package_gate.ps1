# 0.13 卡7 硬门禁：解包安装包后逐文件扫描（只读 dist\_gate7\setup_extract）
# 用法（仓库根执行）：pwsh -NoProfile -File docs\0.13-evidence\card7\scripts\package_gate.ps1
param(
  [string]$ExtractDir = 'D:\dev\SunMoonLink\dist\_gate7\setup_extract',
  [string]$OutFile = 'D:\dev\SunMoonLink\docs\0.13-evidence\card7\logs\gate7_package_scan.txt',
  [string]$LocalBuild = 'D:\dev_fork\Sunshine-Foundation\build\sunshine.exe'
)
$old = '6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12'  # 0.12 基线 host（release-0.4-53）
$new = '100245513910E734287C05F5FC5CFF1854CC0DEDB8D19DEFA30CAC5F2C0694FF'  # dd728602 重编（release-0.4-54）
$forbiddenNames = @('sml-hotkey.exe', 'sml_hotkey.exe')
$forbiddenStrings = @('sml_hotkey', 'sml-hotkey', 'kick_all', 'kick_switch', 'kick_all_hotkey', 'kick_all_pause_seconds', '一键踢人', 'Kick switch')

function Test-BytesPattern([string]$path, [string[]]$patterns) {
  $hits = @{}
  foreach ($p in $patterns) { $hits[$p] = $false }
  $bufSize = 8MB
  $overlap = 512
  $fs = [System.IO.File]::OpenRead($path)
  try {
    $buf = New-Object byte[] ($bufSize + $overlap)
    $prev = 0
    while (($read = $fs.Read($buf, $prev, $bufSize)) -gt 0) {
      $total = $prev + $read
      $text = [System.Text.Encoding]::UTF8.GetString($buf, 0, $total)
      foreach ($p in $patterns) {
        if (-not $hits[$p] -and $text.Contains($p)) { $hits[$p] = $true }
      }
      if ($total -gt $overlap) {
        [Array]::Copy($buf, $total - $overlap, $buf, 0, $overlap)
        $prev = $overlap
      } else { $prev = $total }
    }
  } finally { $fs.Close() }
  return $hits
}

$lines = @()
$lines += "scan_root=$ExtractDir"
$lines += "scanned_at=$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')"
$lines += ''
$lines += '[a] 包内 sunshine.exe（精确名）与本地从 dd728602 构建的 exe 比对'
$exact = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $_.Name -ieq 'sunshine.exe' }
$lines += "count=$($exact.Count)"
$localSha = (Get-FileHash -LiteralPath $LocalBuild -Algorithm SHA256).Hash
$localBytes = (Get-Item -LiteralPath $LocalBuild).Length
$lines += "local_build=$LocalBuild | bytes=$localBytes | sha256=$localSha"
foreach ($h in $exact) {
  $rel = $h.FullName.Substring($ExtractDir.Length + 1)
  $sha = (Get-FileHash -LiteralPath $h.FullName -Algorithm SHA256).Hash
  $lines += "$rel | bytes=$($h.Length) | sha256=$sha | equals_local=$($sha -eq $localSha) | equals_new=$($sha -eq $new) | equals_old=$($sha -eq $old)"
}
$lines += ''
$lines += '[b] 包内 *sunshine*.exe / *gui*.exe / *panel*.exe / *hotkey*.exe / *kick*.exe（全量罗列）'
$like = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $_.Name -match '(?i)(sunshine.*\.exe$|gui.*\.exe$|panel.*\.exe$|hotkey.*\.exe$|kick.*\.exe$)' } | Sort-Object FullName
$lines += "count=$($like.Count)"
foreach ($h in $like) {
  $rel = $h.FullName.Substring($ExtractDir.Length + 1)
  $sha = (Get-FileHash -LiteralPath $h.FullName -Algorithm SHA256).Hash
  $lines += "$rel | bytes=$($h.Length) | sha256=$sha"
}
$lines += ''
$lines += '[c] 包内全部 .exe（全量罗列）'
$exes = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $_.Extension -ieq '.exe' } | Sort-Object FullName
$lines += "exe_total=$($exes.Count)"
foreach ($e in $exes) { $lines += "$($e.FullName.Substring($ExtractDir.Length + 1)) | bytes=$($e.Length)" }
$lines += ''
$lines += '[d] 禁用文件名命中（sml-hotkey.exe / sml_hotkey.exe 等）'
$badNames = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $n = $_.Name; ($forbiddenNames | Where-Object { $n -ieq $_ }).Count -gt 0 }
$lines += "bad_name_hits=$($badNames.Count)"
foreach ($b in $badNames) { $lines += $b.FullName.Substring($ExtractDir.Length + 1) }
$lines += ''
$lines += "[e] 全包逐文件 SHA256：0.12 基线哈希 $old 命中 / 新哈希 $new 命中"
$all = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force
$oldHits = @(); $newHits = @()
foreach ($f in $all) {
  $s = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
  if ($s -eq $old) { $oldHits += $f.FullName.Substring($ExtractDir.Length + 1) }
  if ($s -eq $new) { $newHits += $f.FullName.Substring($ExtractDir.Length + 1) }
}
$lines += "files_hashed=$($all.Count)"
$lines += "old_hash_hits=$($oldHits.Count)"
if ($oldHits.Count) { $lines += $oldHits }
$lines += "new_hash_hits=$($newHits.Count)"
$lines += $newHits
$lines += ''
$lines += '[f] 解包出的 resources\host-setup.ps1 里的 InstalledBy 行'
$hs = Get-Content -LiteralPath (Join-Path $ExtractDir 'resources\host-setup.ps1') -Raw
($hs -split "`n" | Where-Object { $_ -match 'InstalledBy = ' }) | ForEach-Object { $lines += $_.Trim() }
$lines += ''
$lines += '[g] 全包文本/二进制关键字扫描（ASCII + UTF-8）：' + ($forbiddenStrings -join ', ')
$totalHits = 0
foreach ($f in $all) {
  $rel = $f.FullName.Substring($ExtractDir.Length + 1)
  $h = Test-BytesPattern -path $f.FullName -patterns $forbiddenStrings
  $hitNames = @()
  foreach ($k in $h.Keys) { if ($h[$k]) { $hitNames += $k } }
  if ($hitNames.Count -gt 0) { $lines += "$rel | hits=$($hitNames -join ',')"; $totalHits++ }
}
$lines += "forbidden_string_files_hit=$totalHits"
$lines += ''
$lines += '[h] 包内 package.json / app.asar 版本与核心常量（由 asar_scan_013.js 产出，另存 gate7_asar_scan.txt）'
$lines | Out-File -FilePath $OutFile -Encoding utf8
$lines | Out-String
