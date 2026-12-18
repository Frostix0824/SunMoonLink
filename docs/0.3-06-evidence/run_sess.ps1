param([string]$Name,[int]$Seconds)
$sm = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe'
$ev = 'D:\dev\SunMoonLink\docs\0.3-06-evidence'
$env:SML_AUDIO_DUMP = "$ev\$Name.pcm"
& $sm --cancel --host 10.126.126.22 2>&1 | Out-Null
& $sm --host 10.126.126.22 --appid 1191261554 --fps 30 --bitrate 4000 --init-stress 1 --seconds $Seconds *> "$ev\$Name-raw.log"
"$LASTEXITCODE" | Set-Content "$ev\$Name-code.txt"
