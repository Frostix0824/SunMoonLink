param(
  [Parameter(Mandatory=$true)][string]$Command,
  [string]$HostIp = '192.168.31.178',
  [int]$Port = 45679,
  [int]$WaitMs = 8000
)
$ErrorActionPreference = 'Stop'
$c = New-Object System.Net.Sockets.TcpClient
$c.Connect($HostIp, $Port)
$s = $c.GetStream()
$sw = New-Object System.IO.StreamWriter($s, [System.Text.Encoding]::UTF8)
$sw.AutoFlush = $true; $sw.WriteLine($Command)
$buf = New-Object byte[] 65536
$enc = New-Object System.Text.UTF8Encoding($false)
$sb = New-Object System.Text.StringBuilder
$w = [System.Diagnostics.Stopwatch]::StartNew()
while ($w.ElapsedMilliseconds -lt $WaitMs) {
  if ($s.DataAvailable) {
    $n = $s.Read($buf, 0, $buf.Length)
    if ($n -le 0) { break }
    [void]$sb.Append($enc.GetString($buf, 0, $n))
    $t = $sb.ToString().TrimStart([char]0xFEFF)
    if ($t -match 'LOGEND') { break }
    if ($t.Length -gt 0 -and -not $t.StartsWith('LOGSTART') -and $t.EndsWith("`n")) { break }
  } else { Start-Sleep -Milliseconds 40 }
}
$c.Close()
$out = $sb.ToString().TrimStart([char]0xFEFF)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$out.TrimEnd()