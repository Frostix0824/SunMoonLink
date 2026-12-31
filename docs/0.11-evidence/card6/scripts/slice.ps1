# 0.11-E 卡6 取证：把 t07-render.log / app 日志在 [Start, End] 时间窗内的原文切片存到 logs/<Name>.{render,app}.txt
# 用法： pwsh -File slice.ps1 -Name 01_two_screens -Start 2026-12-31T19:10:18 -End 2026-12-31T19:12:00 [-Grep 'pattern']
param(
  [Parameter(Mandatory=$true)][string]$Name,
  [Parameter(Mandatory=$true)][string]$Start,
  [Parameter(Mandatory=$true)][string]$End,
  [string]$Grep = ''
)
$ErrorActionPreference = 'Stop'
$repo = 'D:\dev\SunMoonLink'
$outDir = Join-Path $repo 'docs\0.11-evidence\card6\logs'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$render = Join-Path $repo 'core\build\t07-render.log'
$appLog = Join-Path $env:APPDATA 'SunMoonLink\logs\app-20270101.log'

function SliceFile([string]$path, [string]$outFile) {
  if (-not (Test-Path $path)) { "missing: $path" | Set-Content -Encoding UTF8 $outFile; return }
  $lines = Get-Content $path -ErrorAction SilentlyContinue | Where-Object {
    $_.Length -ge 19 -and ($_.Substring(0,19) -ge $Start) -and ($_.Substring(0,19) -le $End)
  }
  if ($Grep -ne '') { $lines = $lines | Where-Object { $_ -match $Grep } }
  $lines | Set-Content -Encoding UTF8 $outFile
  "wrote $($lines.Count) lines -> $outFile"
}
SliceFile $render (Join-Path $outDir "$Name.render.txt")
SliceFile $appLog (Join-Path $outDir "$Name.app.txt")
