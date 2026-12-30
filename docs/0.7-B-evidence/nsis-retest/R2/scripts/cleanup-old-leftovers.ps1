$ErrorActionPreference='Continue'
Copy-Item -LiteralPath 'C:\ProgramData\SunMoonLink\logs\uninstall-20261230-170905.log' -Destination 'C:\sml_retest_R\logs\B2-old-uninstall-log.txt' -Force
foreach($d in 'C:\Program Files\SunMoonLink','C:\ProgramData\SunMoonLink',"$env:APPDATA\SunMoonLink","$env:LOCALAPPDATA\SunMoonLink"){
  if(Test-Path -LiteralPath $d){
    Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue
    "removed $d exists=$(Test-Path -LiteralPath $d)"
  } else { "absent $d" }
}