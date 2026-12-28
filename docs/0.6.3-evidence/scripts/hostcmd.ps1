param([Parameter(Mandatory=$true)][string]$Command, [string]$HostIp = '198.51.100.178', [int]$Port = 45679, [int]$TimeoutMs = 60000)
$ErrorActionPreference = 'Stop'
$c = New-Object System.Net.Sockets.TcpClient
$ar = $c.BeginConnect($HostIp, $Port, $null, $null)
if (-not $ar.AsyncWaitHandle.WaitOne(5000)) { $c.Close(); throw 'connect timeout' }
$c.EndConnect($ar)
$c.ReceiveTimeout = $TimeoutMs
$sw = New-Object System.IO.StreamWriter($c.GetStream(), [System.Text.Encoding]::UTF8)
$sw.AutoFlush = $true; $sw.WriteLine($Command)
$sr = New-Object System.IO.StreamReader($c.GetStream(), [System.Text.Encoding]::UTF8)
$line = $sr.ReadLine()
if ($line -eq 'LOGSTART') {
  $all = New-Object System.Collections.Generic.List[string]
  while ($true) {
    $l = $sr.ReadLine()
    if ($null -eq $l -or $l -eq 'LOGEND') { break }
    $all.Add($l)
  }
  $line = ($all -join "`n")
}
$c.Close()
$line