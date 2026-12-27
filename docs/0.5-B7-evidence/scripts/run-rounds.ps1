# 0.5-B7-2 evidence: run N rounds; each round = 2 sessions (A/B in session 1, C/D in session 2)
# Usage: powershell -File run-rounds.ps1 -From 1 -To 5
param([int]$From = 1, [int]$To = 5)
$ErrorActionPreference = 'Stop'
$ROOT = 'D:\dev\SunMoonLink'
$SCR  = "$ROOT\docs\0.5-B7-evidence\scripts"
$Dir  = "$ROOT\docs\0.5-B7-evidence\ball"
$JSONL = "$Dir\timeline.jsonl"

function Talk($expr) {
  $raw = & node "$SCR\cdp.js" eval $expr
  if ($LASTEXITCODE -ne 0) { throw "cdp eval failed" }
  $o = $raw | ConvertFrom-Json
  if ($o -is [string] -and $o -match '^[\[\{]') { $o = $o | ConvertFrom-Json }
  return $o
}

for ($r = $From; $r -le $To; $r++) {
  $line1 = & "$SCR\do-session.ps1" -TagA "r$($r)A" -TagB "r$($r)B"
  Add-Content -LiteralPath $JSONL -Value $line1 -Encoding utf8
  Write-Output "round $r AB: $line1"

  $line2 = & "$SCR\do-session.ps1" -TagA "r$($r)C" -TagB "r$($r)D"
  Add-Content -LiteralPath $JSONL -Value $line2 -Encoding utf8
  Write-Output "round $r CD: $line2"

  # round boundary: leave fullscreen and re-enter, so no state carries over
  Talk "(async()=>{ await setDispMode('窗口'); await new Promise(r=>setTimeout(r,1200)); await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,1800)); return JSON.stringify({full:S.full}); })()" | Out-Null
  Write-Output "round $r boundary done"
}
