$ErrorActionPreference='Stop'
$conf='C:\Program Files\SunMoonLink\config\sunshine.conf'
$raw=[IO.File]::ReadAllText($conf)
if($raw -notmatch '(?m)^\s*output_name\s*='){
  $sep=if($raw.EndsWith("`n")){''}else{"`r`n"}
  [IO.File]::AppendAllText($conf,$sep+"output_name = Virtual Display Driver`r`n",(New-Object Text.UTF8Encoding($false)))
}