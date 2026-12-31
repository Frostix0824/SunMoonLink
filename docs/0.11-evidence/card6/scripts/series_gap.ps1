# 0.11-E 卡6：分析 audiometer.ps1 -Series 的时间序列，算「所有被采样 smcore 合起来」的最长掉零间隔（毫秒）。
# 用法： pwsh -File series_gap.ps1 -File <series.txt> [-Thresh 0.01]
param([Parameter(Mandatory=$true)][string]$File, [double]$Thresh = 0.01)
$ErrorActionPreference = 'Stop'
$byT = @{}
foreach ($line in Get-Content $File) {
  if ($line -match '^S t=(\d+) pid=(\d+) peak=([0-9.]+)') {
    $t = [int]$Matches[1]; $p = [double]$Matches[3]
    if (-not $byT.ContainsKey($t)) { $byT[$t] = $p } elseif ($p -gt $byT[$t]) { $byT[$t] = $p }
  }
}
$ts = @($byT.Keys | Sort-Object)
if ($ts.Count -eq 0) { 'no samples'; exit }
$good = @()
foreach ($t in $ts) { if ($byT[$t] -ge $Thresh) { $good += $t } }
"sampled_span_ms=$($ts[-1] - $ts[0]) samples=$($ts.Count) good=$($good.Count) thresh=$Thresh"
if ($good.Count -eq 0) { 'ALL SILENT (every sample below thresh)'; exit }
$first = $good[0]; $last = $good[$good.Count - 1]
$maxGap = 0; $gapAt = ''
for ($i = 1; $i -lt $good.Count; $i++) {
  $d = $good[$i] - $good[$i - 1]
  if ($d -gt $maxGap) { $maxGap = $d; $gapAt = "t=$($good[$i-1])->$($good[$i])" }
}
"first_good_t=$first last_good_t=$last max_gap_ms=$maxGap at=$gapAt"
# 进出静音边沿计数（连续 below 段）
$muteRuns = 0; $inRun = $false
foreach ($t in $ts) {
  $b = $byT[$t] -lt $Thresh
  if ($b -and -not $inRun) { $muteRuns++; $inRun = $true } elseif (-not $b) { $inRun = $false }
}
"below_runs=$muteRuns"
