param([int]$BlockMs = 1600, [string]$RuleName = 'SML-card11-B01-blockA', [string]$Remote = '')
$ErrorActionPreference = 'Stop'
$before = Get-NetFirewallProfile -Name Private | Select Enabled, DefaultInboundAction, DefaultOutboundAction
try {
  $p = @{ Name = $RuleName; DisplayName = $RuleName; Direction = 'Inbound'; Action = 'Block'; Protocol = 'UDP'; Profile = 'Private'; Enabled = 'True' }
  if ($Remote) { $p.RemoteAddress = $Remote }
  New-NetFirewallRule @p | Out-Null
  Start-Sleep -Milliseconds 700
  (Get-NetFirewallRule -Name $RuleName | Select Name, Enabled, Action, Direction, Profile | Format-Table | Out-String).Trim() | Write-Output
  "$([DateTime]::Now.ToString('HH:mm:ss.fff')) rule ready; enabling Private profile"
  Set-NetFirewallProfile -Name Private -Enabled True -DefaultInboundAction Allow -DefaultOutboundAction Allow
  "$([DateTime]::Now.ToString('HH:mm:ss.fff')) fw ON -> blocking UDP remote=[$Remote] for $BlockMs ms"
  Start-Sleep -Milliseconds $BlockMs
  Set-NetFirewallProfile -Name Private -Enabled False
  "$([DateTime]::Now.ToString('HH:mm:ss.fff')) fw OFF"
} finally {
  try { Remove-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue } catch {}
  try { Set-NetFirewallProfile -Name Private -Enabled False -DefaultInboundAction NotConfigured -DefaultOutboundAction NotConfigured } catch { "restore warn: $_" }
  $after = Get-NetFirewallProfile -Name Private | Select Enabled, DefaultInboundAction, DefaultOutboundAction
  "before: Enabled=$($before.Enabled) In=$($before.DefaultInboundAction) Out=$($before.DefaultOutboundAction)"
  "after : Enabled=$($after.Enabled) In=$($after.DefaultInboundAction) Out=$($after.DefaultOutboundAction)"
}
