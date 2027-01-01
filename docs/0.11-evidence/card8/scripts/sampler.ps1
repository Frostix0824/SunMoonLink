param(
  [string]$Tag = 'tier1000',
  [int]$WaitSec = 615,
  [string]$StreamLog = 'D:\dev\SunMoonLink\core\build\stream-ui.tab1.log',
  [string]$RenderLog = 'D:\dev\SunMoonLink\core\build\t07-render.log',
  [string]$OutDir = 'D:\dev\SunMoonLink\docs\0.11-evidence\card8\logs'
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$startLocal = Get-Date
$streamOff = if (Test-Path $StreamLog) { (Get-Item $StreamLog).Length } else { 0 }
$renderOff = if (Test-Path $RenderLog) { (Get-Item $RenderLog).Length } else { 0 }
Start-Sleep -Seconds $WaitSec
$endLocal = Get-Date

function Read-FromOffset([string]$path, [long]$off) {
  if (-not (Test-Path $path)) { return '' }
  $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    if ($off -gt $fs.Length) { $off = 0 }
    [void]$fs.Seek($off, 'Begin')
    $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
    return $sr.ReadToEnd()
  } finally { $fs.Close() }
}

$streamText = Read-FromOffset $StreamLog $streamOff
$renderText = Read-FromOffset $RenderLog $renderOff
$sfile = Join-Path $OutDir "${Tag}_stream.txt"
$rfile = Join-Path $OutDir "${Tag}_render.txt"
Set-Content -LiteralPath $sfile -Value $streamText -Encoding utf8
Set-Content -LiteralPath $rfile -Value $renderText -Encoding utf8

$vstat = @($streamText -split "`r?`n" | Where-Object { $_ -match '^VSTAT recv=' })
$recv = @(); $lostSum = 0; $mxSum = 0; $mgSum = 0; $errSum = 0; $qMax = 0; $rows = @()
foreach ($line in $vstat) {
  if ($line -match '^VSTAT recv=(\d+) req=(\d+) err=(\d+) gap=(\d+) ses=(\d+).*?\bau=(\d+) fr=(\d+) mg=(-?\d+) lost=(\d+)\b.*?\bmx=(-?\d+).*?队列峰值=(\d+)') {
    $o = [ordered]@{
      recv = [int]$Matches[1]; req = [int]$Matches[2]; err = [int]$Matches[3]; gap = [int]$Matches[4]; ses = [int]$Matches[5]
      au = [int]$Matches[6]; fr = [int]$Matches[7]; mg = [int]$Matches[8]; lost = [int]$Matches[9]; mx = [int]$Matches[10]; qPeak = [int]$Matches[11]
    }
    $rows += [pscustomobject]$o
    $recv += $o.recv; $errSum += $o.err; $mgSum += $o.mg; $lostSum += $o.lost; $mxSum += $o.mx
    if ($o.qPeak -gt $qMax) { $qMax = $o.qPeak }
  }
}
$sorted = @($recv | Sort-Object)
$median = 0
if ($sorted.Count -gt 0) { $mid = [int]($sorted.Count / 2); $median = if ($sorted.Count % 2) { $sorted[$mid] } else { ($sorted[$mid-1] + $sorted[$mid]) / 2 } }
$reconnect = @($renderText -split "`r?`n" | Where-Object { $_ -match 'AUTOPICK|render:mount|reconnect|stopReason' })
$summary = [ordered]@{
  tag = $Tag
  startLocal = $startLocal.ToString('yyyy-MM-dd HH:mm:ss')
  endLocal = $endLocal.ToString('yyyy-MM-dd HH:mm:ss')
  waitedSec = [int](($endLocal - $startLocal).TotalSeconds)
  rows = $rows.Count
  recvMedian = $median; recvMin = if ($sorted.Count) { $sorted[0] } else { 0 }; recvMax = if ($sorted.Count) { $sorted[-1] } else { 0 }
  lostSum = $lostSum; mxSum = $mxSum; mgSum = $mgSum; errSum = $errSum; queuePeakMax = $qMax
  auSum = ($rows | Measure-Object -Property au -Sum).Sum
  frSum = ($rows | Measure-Object -Property fr -Sum).Sum
  renderHits = $reconnect
  streamFile = $sfile
}
$summary | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $OutDir "${Tag}_summary.json") -Encoding utf8
Write-Output ($summary | ConvertTo-Json -Depth 5)
