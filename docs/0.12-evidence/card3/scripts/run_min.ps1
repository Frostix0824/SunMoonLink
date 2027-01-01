$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Runtime.InteropServices;
public class W3 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
}
"@
Set-Location D:\dev\SunMoonLink
$out = "D:\dev\SunMoonLink\docs\0.12-evidence\card3\logs"
$c3 = "D:\dev\SunMoonLink\docs\0.12-evidence\card3\scripts\c3.js"
$summary = @()
foreach($t in 100,125,150,175){
  $null = node $c3 eval main "(()=>{S.opts.scale=$t;appliedScale=0;applyScale(true);return 'ok'})()"
  Start-Sleep -Milliseconds 2200
  $p = Get-Process electron | Where-Object { $_.MainWindowTitle -eq 'SunMoonLink' } | Select-Object -First 1
  $h = $p.MainWindowHandle
  [W3]::SetWindowPos($h,[IntPtr]::Zero,100,100,300,200,0x0002 -bor 0x0004 -bor 0x0010) | Out-Null
  Start-Sleep -Milliseconds 1000
  $wr = New-Object W3+RECT; [W3]::GetWindowRect($h,[ref]$wr) | Out-Null
  $cr = New-Object W3+RECT; [W3]::GetClientRect($h,[ref]$cr) | Out-Null
  $raw = node "D:\dev\SunMoonLink\docs\0.12-evidence\card3\scripts\min_pages.js" $t
  $m = $raw | ConvertFrom-Json
  $entry = [ordered]@{
    tier=$t
    outer="$($wr.R-$wr.L)x$($wr.B-$wr.T)"
    client="$($cr.R)x$($cr.B)"
    cssViewport="$($m.settings.viewport.w)x$($m.settings.viewport.h)"
    dpr=$m.settings.viewport.dpr
    settings=[ordered]@{ docScrollW=$m.settings.docScrollW; docClientW=$m.settings.docClientW; mainScrollW=$m.settings.mainScrollW; mainClientW=$m.settings.mainClientW; horizScrollers=$m.settings.horizScrollers.Count; overflowing=$m.settings.overflowing.Count }
    device=[ordered]@{ docScrollW=$m.device.docScrollW; docClientW=$m.device.docClientW; mainScrollW=$m.device.mainScrollW; mainClientW=$m.device.mainClientW; horizScrollers=$m.device.horizScrollers.Count; overflowing=$m.device.overflowing.Count }
  }
  $summary += $entry
  Write-Output ("tier {0}: outer={1} client={2} css={3} | settings docSW/CW={4}/{5} mainSW/CW={6}/{7} scrollers={8} overflow={9} | device docSW/CW={10}/{11} mainSW/CW={12}/{13} scrollers={14} overflow={15}" -f $t,$entry.outer,$entry.client,$entry.cssViewport,$entry.settings.docScrollW,$entry.settings.docClientW,$entry.settings.mainScrollW,$entry.settings.mainClientW,$entry.settings.horizScrollers,$entry.settings.overflowing,$entry.device.docScrollW,$entry.device.docClientW,$entry.device.mainScrollW,$entry.device.mainClientW,$entry.device.horizScrollers,$entry.device.overflowing)
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $out "min_size_summary.json") -Encoding utf8
# 回到 100%
$null = node $c3 eval main "(()=>{S.opts.scale=100;appliedScale=0;applyScale(true);return 'ok'})()"
Start-Sleep -Milliseconds 1500
"done"
