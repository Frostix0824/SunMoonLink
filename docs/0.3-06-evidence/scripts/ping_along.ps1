param(
  [string]$Out = "D:\dev\SunMoonLink\docs\0.3-06-evidence\T1b22-ping.txt",
  [int]$Seconds = 660
)
# 0.3-06h H5-B（并发版）：与音频流同时跑，A(192.168.192.2) -> C(192.168.192.6)，1 次/秒
$deadline = (Get-Date).AddSeconds($Seconds)
$sw = [System.IO.StreamWriter]::new($Out, $false)
while ((Get-Date) -lt $deadline) {
  $t = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  $r = Test-Connection -TargetName 192.168.192.6 -Ping -Count 1 -TimeoutSeconds 3 -ErrorAction SilentlyContinue
  if ($r) { $sw.WriteLine("$t ok $($r.Latency)") } else { $sw.WriteLine("$t lost -1") }
  $sw.Flush()
  Start-Sleep -Milliseconds 800
}
$sw.Dispose()
