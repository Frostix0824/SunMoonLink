param([int]$Seconds = 240, [string]$Out = 'D:\dev\SunMoonLink\docs\0.3-06-evidence\hbA-T1d06.log')
$sw = [System.IO.StreamWriter]::new($Out, $false)
$deadline = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $deadline) {
  $sw.WriteLine([long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
  $sw.Flush()
  Start-Sleep -Milliseconds 100
}
$sw.Close()
