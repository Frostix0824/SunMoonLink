param([int]$TargetPid,[string]$Arg,[string]$Log,[string]$Extra='')
$out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\sml_retest_R2\scripts\clk.ps1' -TargetPid $TargetPid -Arg $Arg 2>&1 | Out-String
Set-Content -LiteralPath $Log -Value $out -Encoding UTF8
Write-Output $out