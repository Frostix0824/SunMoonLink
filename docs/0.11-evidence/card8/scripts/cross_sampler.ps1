param(
  [string]$Tag = 'cross1',
  [int]$WaitSec = 1815,
  [string]$LogA = 'D:\dev\SunMoonLink\core\build\stream-ui.tab1.log',
  [string]$LogB = 'D:\dev\SunMoonLink\core\build\stream-ui.h1_tab1.log',
  [string]$NameA = 'A',
  [string]$NameB = 'I',
  [string]$OutDir = 'D:\dev\SunMoonLink\docs\0.11-evidence\card8\logs'
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$startLocal = Get-Date
function OffOf([string]$p) { if (Test-Path $p) { (Get-Item $p).Length } else { 0 } }
$offA = OffOf $LogA; $offB = OffOf $LogB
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
function Summarize([string]$text, [string]$name) {
  $rows = @()
  foreach ($line in ($text -split "`r?`n")) {
    if ($line -match '^VSTAT recv=(\d+) req=(\d+) err=(\d+) gap=(\d+) ses=(\d+).*?\bau=(\d+) fr=(\d+) mg=(-?\d+) lost=(\d+)\b.*?\bmx=(-?\d+).*?队列峰值=(\d+)') {
      $rows += [pscustomobject][ordered]@{
        name = $name; recv = [int]$Matches[1]; req = [int]$Matches[2]; err = [int]$Matches[3]; gap = [int]$Matches[4]
        au = [int]$Matches[6]; fr = [int]$Matches[7]; mg = [int]$Matches[8]; lost = [int]$Matches[9]; mx = [int]$Matches[10]; qPeak = [int]$Matches[11]
      }
    }
  }
  $recv = @($rows | ForEach-Object { $_.recv } | Sort-Object)
  $med = 0
  if ($recv.Count) { $mid = [int]($recv.Count / 2); $med = if ($recv.Count % 2) { $recv[$mid] } else { ($recv[$mid-1] + $recv[$mid]) / 2 } }
  return [ordered]@{
    name = $name; rows = $rows.Count
    recvMedian = $med; recvMin = if ($recv.Count) { $recv[0] } else { 0 }; recvMax = if ($recv.Count) { $recv[-1] } else { 0 }
    lostSum = ($rows | Measure-Object -Property lost -Sum).Sum
    mxSum = ($rows | Measure-Object -Property mx -Sum).Sum
    mgSum = ($rows | Measure-Object -Property mg -Sum).Sum
    errSum = ($rows | Measure-Object -Property err -Sum).Sum
    queuePeakMax = ($rows | Measure-Object -Property qPeak -Maximum).Maximum
    series = $rows | ForEach-Object { [ordered]@{ t = $_.name; recv = $_.recv; lost = $_.lost; mx = $_.mx; mg = $_.mg; qPeak = $_.qPeak } }
  }
}
$textA = Read-FromOffset $LogA $offA
$textB = Read-FromOffset $LogB $offB
Set-Content -LiteralPath (Join-Path $OutDir "${Tag}_${NameA}_stream.txt") -Value $textA -Encoding utf8
Set-Content -LiteralPath (Join-Path $OutDir "${Tag}_${NameB}_stream.txt") -Value $textB -Encoding utf8
$sumA = Summarize $textA $NameA
$sumB = Summarize $textB $NameB
$out = [ordered]@{
  tag = $Tag; startLocal = $startLocal.ToString('yyyy-MM-dd HH:mm:ss'); endLocal = $endLocal.ToString('yyyy-MM-dd HH:mm:ss')
  waitedSec = [int](($endLocal - $startLocal).TotalSeconds); $NameA = $sumA; $NameB = $sumB
}
$out | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutDir "${Tag}_summary.json") -Encoding utf8
Write-Output ("{0}: {1} rows med={2} kbps min={3} max={4} lost={5} mx={6} qMax={7}" -f $NameA, $sumA.rows, $sumA.recvMedian, $sumA.recvMin, $sumA.recvMax, $sumA.lostSum, $sumA.mxSum, $sumA.queuePeakMax)
Write-Output ("{0}: {1} rows med={2} kbps min={3} max={4} lost={5} mx={6} qMax={7}" -f $NameB, $sumB.rows, $sumB.recvMedian, $sumB.recvMin, $sumB.recvMax, $sumB.lostSum, $sumB.mxSum, $sumB.queuePeakMax)
