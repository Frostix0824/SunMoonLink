$out = "D:\dev\SunMoonLink\docs\0.3-06-evidence\T1b21-ping-c.txt"
$deadline = (Get-Date).AddSeconds(1830)
$sw = [System.IO.StreamWriter]::new($out, $false)
$sw.WriteLine("# 0.3-06h H5-B：A(192.168.192.2) -> C(192.168.192.6) ZeroTier 路径 1 次/秒，30 分钟")
while ((Get-Date) -lt $deadline) {
  $t = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  $r = Test-Connection -TargetName 192.168.192.6 -Ping -Count 1 -TimeoutSeconds 3 -ErrorAction SilentlyContinue
  if ($r) { $sw.WriteLine("$t ok $($r.Latency)") } else { $sw.WriteLine("$t lost -1") }
  $sw.Flush()
  Start-Sleep -Milliseconds 900
}
$sw.Dispose()
