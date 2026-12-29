# 0.6-F: analyze host cursor trace CSV for monotonic sweep segments.
# Usage: pwsh -NoProfile -File host_trace_stats.ps1 -Csv <trace.csv> -Out <stats.txt> [-ScreenW 2560] [-Segments 10]
param(
  [Parameter(Mandatory=$true)][string]$Csv,
  [Parameter(Mandatory=$true)][string]$Out,
  [int]$ScreenW = 2560,
  [int]$Segments = 10,
  [int]$SegmentWindowMs = 800,
  [int]$BounceThreshold = 2
)
$ErrorActionPreference = 'Stop'
$rows = New-Object System.Collections.Generic.List[object]
foreach ($line in Get-Content -LiteralPath $Csv) {
  if ($line -match '^# END') { continue }
  if ($line -match '^elapsed_ms') { continue }
  $p = $line -split ','
  if ($p.Count -lt 4) { continue }
  $rows.Add([pscustomobject]@{ t = [long]$p[0]; ts = $p[1]; x = [int]$p[2]; y = [int]$p[3] })
}
$outLines = New-Object System.Collections.Generic.List[string]
$outLines.Add("file=$Csv")
$outLines.Add("samples=$($rows.Count)")
if ($rows.Count -gt 0) {
  $outLines.Add("time_span_ms=$($rows[0].t)..$($rows[-1].t)")
  $outLines.Add("x_range=$((($rows | Measure-Object x -Minimum).Minimum))..$((($rows | Measure-Object x -Maximum).Maximum))")
  $outLines.Add("y_values=$(($rows | Select-Object -ExpandProperty y | Sort-Object -Unique) -join ';')")
  $maxSampleGap = 0
  for ($i = 1; $i -lt $rows.Count; $i++) { $g = $rows[$i].t - $rows[$i-1].t; if ($g -gt $maxSampleGap) { $maxSampleGap = $g } }
  $outLines.Add("max_sample_gap_ms=$maxSampleGap")

  # Detect sweep phases: contiguous runs of non-decreasing (right) or non-increasing (left) x,
  # allowing a stationary plateau between direction reversals; a reversal is a change of delta sign
  # sustained beyond a window.
  # Simpler robust approach: mark each sample's delta, collapse runs where x doesn't change.
  $moves = New-Object System.Collections.Generic.List[object]
  $prev = $rows[0].x
  for ($i = 1; $i -lt $rows.Count; $i++) {
    $dx = $rows[$i].x - $prev
    if ($dx -ne 0) { $moves.Add([pscustomobject]@{ idx = $i; t = $rows[$i].t; x = $rows[$i].x; prevx = $prev; dx = $dx; dir = [Math]::Sign($dx) }); $prev = $rows[$i].x }
  }
  $outLines.Add("move_samples=$($moves.Count)")
  $maxStep = 0
  foreach ($m in $moves) { if ([Math]::Abs($m.dx) -gt $maxStep) { $maxStep = [Math]::Abs($m.dx) } }
  $outLines.Add("max_single_step_px=$maxStep")

  # Build segments: start a new segment when direction flips and the new direction persists for >= 2 moves
  $segs = New-Object System.Collections.Generic.List[object]
  if ($moves.Count -gt 0) {
    $segStartIdx = 0
    $curDir = $moves[0].dir
    for ($i = 1; $i -lt $moves.Count; $i++) {
      if ($moves[$i].dir -ne $curDir) {
        # confirm sustained reversal: next move also in new dir or this is last
        if ($i + 1 -lt $moves.Count -and $moves[$i+1].dir -ne $curDir) {
          $segs.Add([pscustomobject]@{ dir = $curDir; from = $segStartIdx; to = $i - 1 })
          $segStartIdx = $i
          $curDir = $moves[$i].dir
        }
      }
    }
    $segs.Add([pscustomobject]@{ dir = $curDir; from = $segStartIdx; to = $moves.Count - 1 })
  }

  # Merge tiny wobble segments (fewer than 5 moves or span < 50px) into neighbor: report and drop them from boundary stats
  $outLines.Add("raw_segments=$($segs.Count)")
  $tmp = 0
  foreach ($s in $segs) {
    $a = $moves[$s.from]; $b = $moves[$s.to]
    $span = [Math]::Abs($b.x - $a.prevx)
    if ($span -lt 50) { $tmp++ }
  }
  $outLines.Add("tiny_segments_span_lt_50px=$tmp")

  $segNo = 0
  $outLines.Add("segment_table: idx,dir,start_ms,end_ms,start_x,end_x,span_px,moves,max_bounce_px,bounce_gt_threshold,non_monotonic_samples")
  $allMaxBounce = 0; $allBounceOver = 0; $allNonMono = 0
  foreach ($s in $segs) {
    $a = $moves[$s.from]; $b = $moves[$s.to]
    $startX = $a.prevx; $endX = $b.x; $span = $endX - $startX
    if ([Math]::Abs($span) -lt 50) { continue }
    $segNo++
    $extreme = $startX
    $maxBounce = 0
    $nonMono = 0
    for ($k = $a.idx; $k -le $rows.Count -and $rows[$k].t -le $b.t; $k++) {
      $x = $rows[$k].x
      if ($s.dir -gt 0) {
        if ($x -gt $extreme) { $extreme = $x }
        else {
          $back = $extreme - $x
          if ($back -gt $maxBounce) { $maxBounce = $back }
          if ($x -lt $extreme) { $nonMono++ }
        }
      } else {
        if ($x -lt $extreme) { $extreme = $x }
        else {
          $back = $x - $extreme
          if ($back -gt $maxBounce) { $maxBounce = $back }
          if ($x -gt $extreme) { $nonMono++ }
        }
      }
    }
    $over = if ($maxBounce -gt $BounceThreshold) { 1 } else { 0 }
    if ($maxBounce -gt $allMaxBounce) { $allMaxBounce = $maxBounce }
    $allBounceOver += $over
    $allNonMono += $nonMono
    $dirName = if ($s.dir -gt 0) { 'R' } else { 'L' }
    $outLines.Add(("  {0},{1},{2},{3},{4},{5},{6},{7},{8},{9},{10}" -f $segNo, $dirName, $a.t, $b.t, $startX, $endX, $span, ($s.to - $s.from + 1), $maxBounce, $over, $nonMono))
  }
  $outLines.Add("segments_detected=$segNo")
  $outLines.Add("max_bounce_px=$allMaxBounce")
  $outLines.Add("bounce_gt_${BounceThreshold}px_count=$allBounceOver")
  $outLines.Add("non_monotonic_samples_total=$allNonMono")
  $xmin = ($rows | Measure-Object x -Minimum).Minimum; $xmax = ($rows | Measure-Object x -Maximum).Maximum
  $outLines.Add("bounds_ok=$(if ($xmin -ge 0 -and $xmax -le ($ScreenW-1)) { 'yes' } else { 'no' }) (x in 0..$($ScreenW-1))")
}
$outLines | Set-Content -LiteralPath $Out -Encoding utf8
$outLines -join "`n"