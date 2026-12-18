param(
  [string]$Out = "D:\dev\SunMoonLink\docs\0.3-06-evidence\ping-T1d03.log",
  [int]$Seconds = 900,
  [string]$Target = "10.126.126.22"
)
# 1 次/秒 ICMP，用 .NET Ping 类（与语言/区域设置无关），兼容 PowerShell 5.1
$ping = New-Object System.Net.NetworkInformation.Ping
$deadline = (Get-Date).AddSeconds($Seconds)
$sw = [System.IO.StreamWriter]::new($Out, $false)
while ((Get-Date) -lt $deadline) {
  $t = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  try {
    $r = $ping.Send($Target, 1000)
    if ($r.Status -eq 'Success') { $sw.WriteLine("$t ok $($r.RoundtripTime)") }
    else { $sw.WriteLine("$t lost -1") }
  } catch { $sw.WriteLine("$t lost -1") }
  $sw.Flush()
  Start-Sleep -Milliseconds 200
}
$sw.Close()
