# 0.5-B7-2 evidence: rebuild timeline.jsonl (drop superseded rows), then emit
# ball/点球时间线.md and ball/timeline.tsv with the four key instants per group.
# Clock note: wall clock of the core log instants = core [t] (seconds, ms precision) + offsetMs
# measured per session by pairing the last timestamped core line with the wall clock at read time.
# This offset is an estimate (log flush latency),误差约数十毫秒; the Δ numbers are labeled accordingly.
$ErrorActionPreference = 'Stop'
$Dir = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\ball'
$JSONL = "$Dir\timeline.jsonl"

function Read-Shared($path) {
  $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  $sr = New-Object System.IO.StreamReader($fs)
  $txt = $sr.ReadToEnd(); $sr.Dispose(); $fs.Dispose()
  return $txt
}

# 1) keep only the last row per tag pair
$rows = @()
foreach ($ln in (Get-Content $JSONL -Encoding utf8)) {
  if (-not $ln.Trim()) { continue }
  $o = $ln | ConvertFrom-Json
  $rows += $o
}
$last = @{}
foreach ($o in $rows) { $last["$($o.tagA)-$($o.tagB)"] = $o }
$ordered = $rows | ForEach-Object { "$($_.tagA)-$($_.tagB)" } | Sort-Object -Unique
$out = @()
foreach ($k in $ordered) { $out += ($last[$k] | ConvertTo-Json -Compress -Depth 5) }
$out | Set-Content -LiteralPath $JSONL -Encoding utf8
"timeline.jsonl 保留 $($out.Count) 场"

# 2) build the timeline
$md = New-Object System.Collections.Generic.List[string]
$tsv = New-Object System.Collections.Generic.List[string]
$md.Add('# 0.5-B7-2 点球时间线')
$md.Add('')
$md.Add('四个时刻：① 点球（真实鼠标按下，SendInput，墙钟 ms）；② rect 0×0 下发（渲染层 rectOfEl 返回 0×0 的那一拍，墙钟 ms，探针注入测得）；③ overlay hidden 日志（core `rect 0x0 -> overlay hidden by request`）；④ overlay shown 日志（core `host restored / rect restored -> overlay shown`）。')
$md.Add('')
$md.Add('③④ 的墙钟 = core 日志相对秒 + 每场校准偏移（读日志尾最后一条带时间戳的行与读取墙钟配对），偏移量随场列出，误差约数十毫秒；Δ 为相对同一组点球时刻的毫秒差，负值表示日志时刻早于点球（钟差/日志延迟）。')
$md.Add('')
$md.Add('| 组 | 形态 | ① 点球 | ② rect 0×0 下发 | ③ hidden | ④ shown | Δ(①→②) | Δ(①→③) | Δ(①→④) |')
$md.Add('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
$tsv.Add("tag`tkind`tclick_ms`tclick_at`trect_ms`trect_delta`thidden_ms`thidden_delta`tshown_ms`tshown_delta`toffset_ms")

$keys = $ordered
foreach ($k in $keys) {
  $o = $last[$k]
  $coreTxt = Read-Shared "$Dir\$($o.tagA)_core.txt"
  $hidT = $null; $shoT = $null
  foreach ($ln in ($coreTxt -split "`n")) {
    if ($ln -match '^\[\s*(\d+\.\d+)\].*overlay hidden by request') { $hidT = [double]$matches[1] }
    if ($ln -match '^\[\s*(\d+\.\d+)\].*overlay shown') { $shoT = [double]$matches[1] }
  }
  $off = [long]$o.coreOffsetMs
  $hidMs = if ($hidT -ne $null) { $off + [long]($hidT * 1000) } else { $null }
  $shoMs = if ($shoT -ne $null) { $off + [long]($shoT * 1000) } else { $null }

  # group A = click 1 (menu opens), group B = click 2 (menu closes)
  $rl = $o.reclogA | ConvertFrom-Json
  if ($rl -isnot [array]) { $rl = @($rl) }
  $z1 = ($rl | Where-Object { $_.z -eq 1 } | Select-Object -First 1)
  $clickA = [long]$o.tA
  $rectA = if ($z1) { [long]$z1.t } else { $null }
  $dA1 = if ($rectA) { $rectA - $clickA } else { $null }
  $dA3 = if ($hidMs) { $hidMs - $clickA } else { $null }

  $rlB = $o.reclogB | ConvertFrom-Json
  if ($rlB -isnot [array]) { $rlB = @($rlB) }
  $z0 = ($rlB | Where-Object { $_.z -eq 0 } | Select-Object -Last 1)
  $clickB = [long]$o.tB
  $rectB = if ($z0) { [long]$z0.t } else { $null }
  $dB2 = if ($rectB) { $rectB - $clickB } else { $null }
  $dB4 = if ($shoMs) { $shoMs - $clickB } else { $null }

  $md.Add("| $($o.tagA) | 点球①·菜单打开（画面收起） | $clickA | $rectA | $hidMs | — | $dA1 | $dA3 | — |")
  $md.Add("| $($o.tagB) | 点球②·菜单关闭（画面恢复） | $clickB | $rectB | — | $shoMs | $dB2 | — | $dB4 |")
  $tsv.Add("$($o.tagA)`topen`t$clickA`t$($o.atA)`t$rectA`t$dA1`t$hidMs`t$dA3`t`t$off")
  $tsv.Add("$($o.tagB)`tclose`t$clickB`t$($o.atB)`t$rectB`t$dB2`t`t`t$shoMs`t$dB4`t$off")
}

$md | Set-Content -LiteralPath "$Dir\点球时间线.md" -Encoding utf8
$tsv | Set-Content -LiteralPath "$Dir\timeline.tsv" -Encoding utf8
"已写 点球时间线.md / timeline.tsv：$($keys.Count) 场"
