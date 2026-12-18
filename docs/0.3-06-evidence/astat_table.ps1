$p = 'D:\dev\SunMoonLink\docs\0.3-06-evidence\T1d01-raw.log'
$fs = [System.IO.File]::Open($p, 'Open', 'Read', 'ReadWrite')
$sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::GetEncoding(936))
$t = $sr.ReadToEnd()
$sr.Close(); $fs.Close()

$a = ($t -split "`r?`n") | Where-Object { $_ -match '^ASTAT' }
"ASTAT rows=$($a.Count)"
$base = [long](([regex]::Match($a[0], 'firstwall=(\d+)')).Groups[1].Value)
$dt = [DateTimeOffset]::FromUnixTimeMilliseconds($base).ToOffset([TimeSpan]::FromHours(8))
"firstwall -> $($dt.ToString('HH:mm:ss.fff'))"

function F($line, $k) {
  $m = [regex]::Match($line, "(?:^|\s)$([regex]::Escape($k))=([^\s]+)")
  if ($m.Success) { $m.Groups[1].Value } else { '' }
}

$i = 0
$rows = foreach ($line in $a) {
  $i++
  $st = $dt.AddSeconds(($i - 1) * 10).ToString('HH:mm:ss')
  $en = $dt.AddSeconds($i * 10).ToString('HH:mm:ss')
  [pscustomobject]@{
    n = $i
    win = "$st-$en"
    pkt = F $line 'pkt'
    lost = F $line 'lost'
    dec = F $line 'dec'
    trim = F $line 'trim'
    realign = F $line 'realigns'
    und = F $line 'und'
    ring = F $line 'ring'
    pgapmax = F $line 'max'
    p95 = F $line 'p95'
    n100 = F $line 'n>100ms'
    buf = F $line 'buf'
    plc = F $line 'plc'
    stall = F $line 'stall'
    reopen = F $line 'reopen'
  }
}
$rows | Format-Table -AutoSize | Out-String -Width 220
