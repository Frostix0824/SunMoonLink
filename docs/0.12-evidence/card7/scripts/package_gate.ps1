# 0.12 卡5 硬门禁：解包安装包后逐文件扫描（只读 dist\_gate5\setup_extract）
# 用法（仓库根执行）：pwsh -NoProfile -File docs\0.12-evidence\card5\scripts\package_gate.ps1 -ExtractDir dist\_gate5\setup_extract -OutFile docs\0.12-evidence\card5\logs\gate5_package_scan.txt
param(
  [string]$ExtractDir = 'D:\dev\SunMoonLink\dist\_gate5\setup_extract',
  [string]$OutFile = 'D:\dev\SunMoonLink\docs\0.12-evidence\card5\logs\gate5_package_scan.txt'
)
$old = 'B444F26CD67E9B5DBEEDBBEBF238154C13FC305B1DE6AB7447BEE0453F7A61E4'  # 0.11 老 host exe（release-0.4-52）
$new = '6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12'  # dd72860 构建（release-0.4-53）
$lines = @()
$lines += "scan_root=$ExtractDir"
$lines += "scanned_at=$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')"
$lines += ''
$lines += '[a] find 式：包内文件名恰为 sunshine.exe（不区分大小写）的全部命中（递归全目录：根、tools、assets、resources、resources\core、resources\vdd ...）'
$exact = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $_.Name -ieq 'sunshine.exe' }
$lines += "count=$($exact.Count)"
foreach ($h in $exact) {
  $rel = $h.FullName.Substring($ExtractDir.Length + 1)
  $sha = (Get-FileHash -LiteralPath $h.FullName -Algorithm SHA256).Hash
  $lines += "$rel | bytes=$($h.Length) | sha256=$sha | equals_new=$($sha -eq $new) | equals_old=$($sha -eq $old)"
}
$lines += ''
$lines += '[b] find 式：包内 *sunshine*.exe（含服务外壳）'
$like = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $_.Name -match '(?i)sunshine.*\.exe$' } | Sort-Object FullName
$lines += "count=$($like.Count)"
foreach ($h in $like) {
  $rel = $h.FullName.Substring($ExtractDir.Length + 1)
  $sha = (Get-FileHash -LiteralPath $h.FullName -Algorithm SHA256).Hash
  $lines += "$rel | bytes=$($h.Length) | sha256=$sha"
}
$lines += '（注：tools\sunshinesvc.exe 是服务外壳 sunshinesvc，不是 sunshine.exe）'
$lines += ''
$lines += '[c] find 式：包内全部 .exe（全量罗列）'
$exes = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Force | Where-Object { $_.Extension -ieq '.exe' } | Sort-Object FullName
$lines += "exe_total=$($exes.Count)"
foreach ($e in $exes) { $lines += "$($e.FullName.Substring($ExtractDir.Length + 1)) | bytes=$($e.Length)" }
$lines += ''
$lines += "[d] 全包逐文件 SHA256：是否残留 0.11 老 exe 哈希 $old"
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
$lines += '[e] 解包出的 resources\host-setup.ps1 里的 InstalledBy 行'
$hs = Get-Content -LiteralPath (Join-Path $ExtractDir 'resources\host-setup.ps1') -Raw
($hs -split "`n" | Where-Object { $_ -match 'InstalledBy = ' }) | ForEach-Object { $lines += $_.Trim() }
$lines | Out-File -FilePath $OutFile -Encoding utf8
$lines | Out-String
