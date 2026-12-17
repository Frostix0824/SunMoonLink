param(
  [string]$Out = "D:\dev\SunMoonLink\docs\0.3-06-evidence\T1b22-ping.txt",
  [int]$Seconds = 660,
  [string]$Target = "192.168.192.6"
)
# 与音频流同刻 1 次/秒 ICMP；默认 ZeroTier，J1 直连对照传 10.126.126.22
$deadline = (Get-Date).AddSeconds($Seconds)
$sw = [System.IO.StreamWriter]::new($Out, $false)
while ((Get-Date) -lt $deadline) {
  $t = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  $r = Test-Connection -TargetName $Target -Ping -Count 1 -TimeoutSeconds 3 -ErrorAction SilentlyContinue
  if ($r) { $sw.WriteLine("$t ok $($r.Latency)") } else { $sw.WriteLine("$t lost -1") }
  $sw.Flush()
  Start-Sleep -Milliseconds 800
}
$sw.Dispose()
