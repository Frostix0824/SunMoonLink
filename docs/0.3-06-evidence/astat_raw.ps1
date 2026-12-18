$p = 'D:\dev\SunMoonLink\docs\0.3-06-evidence\T1d01-raw.log'
$fs = [System.IO.File]::Open($p, 'Open', 'Read', 'ReadWrite')
$sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::GetEncoding(936))
$t = $sr.ReadToEnd()
$sr.Close(); $fs.Close()
$a = ($t -split "`r?`n") | Where-Object { $_ -match '^ASTAT' }
"==== raw ASTAT n=31..45 ===="
for ($i = 30; $i -le 44; $i++) { "n=$($i+1): " + $a[$i] }
"==== raw ASTAT n=58..64 ===="
for ($i = 57; $i -le 63; $i++) { "n=$($i+1): " + $a[$i] }
