# T04 phase B acceptance: does the render overlay track the Electron window exactly?
#
# IMPORTANT: this script never measures window geometry itself.
#   powershell.exe / pwsh.exe are DPI-unaware on this box, so SetProcessDpiAwarenessContext
#   returns False inside them and every coordinate they read is virtualized at 125%/150%.
#   All geometry therefore comes from winmove.exe, which declares PER_MONITOR_AWARE_V2.
# The page rectangle comes from core\build\testdata\slot-rect.json, which the page rewrites
# every 100 ms (timestamped), so we compare against "now" instead of a stale log line.

param(
    [ValidateSet("drag", "max", "cross", "all")]
    [string]$Mode = "all",
    [int]$Steps = 30
)

$wn = "D:\dev\SunMoonLink\core\build\Release\winmove.exe"
$probeFile = "D:\dev\SunMoonLink\core\build\testdata\slot-rect.json"
$logsDir = "D:\dev\SunMoonLink\core\build\Release\logs"
$maxErr = 0

if (-not (Test-Path $wn)) { Write-Output "FAIL: winmove.exe missing"; exit 1 }

$hostProc = Get-Process electron -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowTitle -eq 'SunMoonLink' } | Select-Object -First 1
$rendProc = Get-Process smlrender -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $hostProc) { Write-Output "FAIL: Electron window not found (start it with SML_RENDER_AUTOMOUNT=1)"; exit 1 }
if (-not $rendProc) { Write-Output "FAIL: smlrender.exe not running (nothing mounted)"; exit 1 }

function Query([string[]]$argv) {
    $line = (& $wn @argv) | Out-String
    if ($line -match "window=(-?\d+),(-?\d+) (\d+)x(\d+) client=(\d+)x(\d+) clientOrigin=(-?\d+),(-?\d+) dpi=(\d+)") {
        return [pscustomobject]@{
            hwndX = [int]$Matches[1]; hwndY = [int]$Matches[2]
            winW = [int]$Matches[3]; winH = [int]$Matches[4]
            cliW = [int]$Matches[5]; cliH = [int]$Matches[6]
            orgX = [int]$Matches[7]; orgY = [int]$Matches[8]; dpi = [int]$Matches[9]
        }
    }
    return $null
}

function HostInfo  { Query @('--find', 'SunMoonLink', '--query') }
function RenderInfo { Query @('--pid', "$($rendProc.Id)", '--query') }

# Fresh page rect: only accept a heartbeat younger than 100 ms.
function PageRect {
    for ($i = 0; $i -lt 20; $i++) {
        if (Test-Path $probeFile) {
            try {
                $j = Get-Content $probeFile -Raw | ConvertFrom-Json
                $age = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) - [int64]$j.t
                if ($age -le 100) {
                    return [pscustomobject]@{
                        x = [int]$j.rect.x; y = [int]$j.rect.y; w = [int]$j.rect.w; h = [int]$j.rect.h
                        dpr = [double]$j.dpr; cssW = [double]$j.css.w; cssH = [double]$j.css.h
                        age = $age
                    }
                }
            } catch { }
        }
        Start-Sleep -Milliseconds 20
    }
    return $null
}

function Sample([string]$label) {
    $h = HostInfo; $r = RenderInfo; $p = PageRect
    if (-not $h -or -not $r) { Write-Output ("{0,-16} FAIL: cannot query windows" -f $label); return }
    if (-not $p) {
        Write-Output ("{0,-16} page rect STALE (>100ms) -- check the page heartbeat" -f $label)
        return
    }
    $ex = $h.orgX + $p.x; $ey = $h.orgY + $p.y
    # 渲染端会把矩形 clamp 在客户区内（画面不许超出 Electron 窗口），所以期望值也按同样的规则算
    $px = [int]$p.x; $py = [int]$p.y; $pw = [int]$p.w; $ph = [int]$p.h
    $ew = $pw
    if ($ew -gt ($h.cliW - $px)) { $ew = $h.cliW - $px }
    if ($ew -lt 1) { $ew = 1 }
    $eh = $ph
    if ($eh -gt ($h.cliH - $py)) { $eh = $h.cliH - $py }
    if ($eh -lt 1) { $eh = 1 }
    $dx = $r.hwndX - $ex; $dy = $r.hwndY - $ey
    $dw = $r.winW - $ew; $dh = $r.winH - $eh
    $e = [Math]::Max([Math]::Max([Math]::Abs($dx), [Math]::Abs($dy)), [Math]::Max([Math]::Abs($dw), [Math]::Abs($dh)))
    if ($e -gt $script:maxErr) { $script:maxErr = $e }
    $inside = ($p.x + $p.w -le $h.cliW) -and ($p.y + $p.h -le $h.cliH)
    $cssMatch = ([Math]::Round($p.cssW * $p.dpr) -eq $p.w) -and ([Math]::Round($p.cssH * $p.dpr) -eq $p.h)
    Write-Output ("{0,-16} page=({1},{2} {3}x{4}) client=({5},{6} {7}x{8}) ours=({9},{10} {11}x{12}) err=({13},{14},{15},{16}) expectedClamped={17} dpi={18} dpr={19} cssFit={20} pageFitsClient={21}" -f `
        $label, $p.x, $p.y, $p.w, $p.h, $h.orgX, $h.orgY, $h.cliW, $h.cliH, $r.hwndX, $r.hwndY, $r.winW, $r.winH, `
        $dx, $dy, $dw, $dh, (-not $inside), $h.dpi, $p.dpr, $cssMatch, $inside)
}

Write-Output ("host pid={0} render pid={1}" -f $hostProc.Id, $rendProc.Id)
Write-Output "baseline:"
Sample "baseline"

if ($Mode -eq "all" -or $Mode -eq "drag") {
    $h = HostInfo
    for ($i = 1; $i -le $Steps; $i++) {
        & $wn --find SunMoonLink --rect ("{0},{1},{2},{3}" -f ($h.hwndX - 8 * $i), ($h.hwndY - 4 * $i), $h.winW, $h.winH) > $null
        Start-Sleep -Milliseconds 25
        if ($i % 5 -eq 0) { Sample ("drag step {0}" -f $i) }
    }
    Start-Sleep -Milliseconds 200
    Sample "dragged"
}

if ($Mode -eq "all" -or $Mode -eq "max") {
    Add-Type -Namespace Tf -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
'@ -ErrorAction SilentlyContinue
    $hh = [IntPtr]$hostProc.MainWindowHandle
    [Tf.Win]::ShowWindow($hh, 3) | Out-Null; Start-Sleep -Milliseconds 900; Sample "maximized"
    [Tf.Win]::ShowWindow($hh, 9) | Out-Null; Start-Sleep -Milliseconds 900; Sample "restored"
    [Tf.Win]::ShowWindow($hh, 6) | Out-Null; Start-Sleep -Milliseconds 900
    $rn = RenderInfo
    Write-Output ("minimized: render window query -> " + ($(if ($rn) { "still returned (unexpected)" } else { "hidden/no visible window (expected)" })))
    [Tf.Win]::ShowWindow($hh, 9) | Out-Null; Start-Sleep -Milliseconds 900; Sample "after-minimize"
}

if ($Mode -eq "all" -or $Mode -eq "cross") {
    # DISPLAY2 starts at x=-2560; ask for a size that fits inside it.
    $h = HostInfo
    & $wn --find SunMoonLink --rect "-2450,150,1000,700" > $null
    Start-Sleep -Milliseconds 1200
    Sample "display2"
    & $wn --find SunMoonLink --rect "400,150,1180,760" > $null
    Start-Sleep -Milliseconds 1200
    Sample "back-to-display1"
}

Write-Output ("max |error| = {0} px (acceptance: <= 1)" -f $maxErr)
Write-Output "NOTE: 'err' = our window - (client origin + page rect); 'cssFit' = page rect equals css x dpr"
