param(
    [string]$Out = "D:\dev\SunMoonLink\docs\0.3-06-evidence\T1b18-cpu.csv",
    [int]$Seconds = 700
)
# V3：采样 smcore 的单核占用（%）。用「累计 CPU 秒差 / 墙钟差」算，不受瞬间抖动影响。
$prev = $null
$t0 = Get-Date
"t,proc_id,core_pct,mem_mb" | Set-Content -Path $Out -Encoding utf8
while (((Get-Date) - $t0).TotalSeconds -lt $Seconds) {
    $p = Get-Process -Name smcore -ErrorAction SilentlyContinue
    if ($p) {
        $now = Get-Date
        if ($prev) {
            $dc = $now - $prev.t
            $dproc = $p.TotalProcessorTime - $prev.cpu
            $pct = 100.0 * $dproc.TotalSeconds / [Math]::Max($dc.TotalSeconds, 0.001)
            $nproc = (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
            "{0},{1},{2:N2},{3:N1}" -f ([int]((($now - $t0).TotalSeconds))), $p.Id, ($pct / $nproc), ($p.WorkingSet64 / 1MB) | Add-Content -Path $Out -Encoding utf8
        }
        $prev = @{ t = (Get-Date); cpu = $p.TotalProcessorTime }
    }
    Start-Sleep -Seconds 5
}
