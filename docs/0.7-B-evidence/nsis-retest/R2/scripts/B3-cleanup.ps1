Start-Transcript -Path 'C:\sml_retest_R2\logs\B3\restore-baseline.log' -Force | Out-Null
foreach($d in 'C:\Program Files\SunMoonLink','C:\ProgramData\SunMoonLink',"$env:APPDATA\SunMoonLink","$env:LOCALAPPDATA\SunMoonLink"){
  if(Test-Path -LiteralPath $d){
    $cnt=@(Get-ChildItem -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue).Count
    Write-Output "cleaning $d childCount=$cnt"
    Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue
    Write-Output "removed $d exists=$(Test-Path -LiteralPath $d)"
  } else { Write-Output "absent $d" }
}
Stop-Transcript | Out-Null