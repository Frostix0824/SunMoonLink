param(
  [string]$OutDir = 'C:\Users\Administrator\Desktop\0.4D-A\autoplay',
  [string]$StopFile = 'C:\Users\Administrator\Desktop\0.4D-A\autoplayD.stop',
  [string]$Modes = 'tone,tone,pulse'
)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$playat = 'C:\Users\Administrator\Desktop\0.4A-A\playat.exe'
$tone   = 'C:\Users\Administrator\Desktop\0.4A-A\tone1k_gated.wav'
$pulse  = 'C:\Users\Administrator\Desktop\0.4A-A\pulse_lead1s_50ms.wav'
$sun = 'C:\Program Files\SunMoonLink\config\sunshine.log'
$modesArr = $Modes.Split(',')
$log = Join-Path $OutDir 'autoplayD.log'
function W([string]$m){ Add-Content -LiteralPath $log -Value ("{0} {1}" -f (Get-Date -Format 'HH:mm:ss.fff'), $m) -Encoding utf8 }
function Get-Tail([string]$path, [int]$n) {
  try {
    $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
    try {
      $len = $fs.Length; $start = [Math]::Max(0, $len - $n)
      $fs.Seek($start, 'Begin') | Out-Null
      $buf = New-Object byte[] ($len - $start)
      $fs.Read($buf, 0, $buf.Length) | Out-Null
      return [System.Text.Encoding]::UTF8.GetString($buf)
    } finally { $fs.Dispose() }
  } catch { return '' }
}
W ("start modes=" + ($modesArr -join '|'))
$wasConn = $false; $sess = 0; $done = $false; $lastTick = Get-Date
while (-not (Test-Path -LiteralPath $StopFile)) {
  $tail = Get-Tail $sun 16384
  $iConn = $tail.LastIndexOf('CLIENT CONNECTED')
  $iDisc = $tail.LastIndexOf('CLIENT DISCONNECTED')
  $conn = ($iConn -gt $iDisc -and $iConn -ge 0)
  if (((Get-Date) - $lastTick).TotalSeconds -ge 15) { $lastTick = Get-Date; W ("tick conn=$conn sess=$sess") }
  if ($conn -and -not $wasConn) { $wasConn = $true; $sess++; $done = $false; W ("conn-up sess=$sess") }
  if (-not $conn -and $wasConn) { W ("conn-down sess=$sess"); $wasConn = $false }
  if ($conn -and -not $done) {
    $mode = $modesArr[[Math]::Min($sess - 1, $modesArr.Count - 1)]
    if ($mode -eq 'tone') {
      $tag = Get-Date -Format 'HHmmssfff'
      $plog = Join-Path $OutDir ("tone_s{0}_{1}.playlog.txt" -f $sess, $tag)
      W ("play tone sess=$sess delay=1200 -> " + (Split-Path $plog -Leaf))
      & $playat $tone 1200 '-1' $plog
      W ("play tone end sess=$sess code=$LASTEXITCODE")
      $done = $true
    } elseif ($mode -eq 'pulse') {
      W ("pulse sess=$sess wait=5000")
      Start-Sleep -Milliseconds 5000
      $tag = Get-Date -Format 'HHmmssfff'
      $plog = Join-Path $OutDir ("pulse_s{0}_{1}.playlog.txt" -f $sess, $tag)
      W ("play pulse sess=$sess delay=1000 pulseAt=1000 -> " + (Split-Path $plog -Leaf))
      & $playat $pulse 1000 1000 $plog
      W ("play pulse end sess=$sess code=$LASTEXITCODE")
      $done = $true
    } else { $done = $true }
  } else {
    Start-Sleep -Milliseconds 100
  }
}
W 'stop flag seen'