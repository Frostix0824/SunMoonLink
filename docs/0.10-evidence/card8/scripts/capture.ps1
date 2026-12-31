# 0.10 卡7 取证：把 t07-render.log 自上次抓取之后的新增行（含 TOPMOST/MENUOPEN/DISP 等）落到 card7\logs\<Name>.txt
# 用法： & .\capture.ps1 -Name '01_menu_click_away'
param([Parameter(Mandatory=$true)][string]$Name)
$ErrorActionPreference = 'Stop'
$dir = 'D:\dev\SunMoonLink\docs\0.10-evidence\card7\logs'
$log = 'D:\dev\SunMoonLink\core\build\t07-render.log'
$mk = Join-Path $dir '_marker.txt'
$off = 0
if (Test-Path $mk) { $off = [int](Get-Content $mk) } else { $off = [int](Get-Content (Join-Path $dir '00_renderlog_lineoffset.txt')) }
$all = Get-Content $log
$new = @($all | Select-Object -Skip $off)
($all | Measure-Object -Line).Lines | Set-Content $mk
$new | Set-Content -Encoding UTF8 (Join-Path $dir ($Name + '.txt'))
"captured $($new.Count) lines -> $Name.txt"
$new | ForEach-Object { $_ }
