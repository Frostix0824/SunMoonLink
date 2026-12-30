param([string]$Expr='1+1',[int]$Port=9333,[int]$TimeoutMs=12000)
$ErrorActionPreference='Stop'
$t=(Invoke-RestMethod "http://127.0.0.1:$Port/json" -TimeoutSec 8)|Where-Object{$_.type -eq 'page' -and $_.url -notmatch 'menu=1'}|Select-Object -First 1
if(-not $t){throw 'no page target'}
$ws=New-Object System.Net.WebSockets.ClientWebSocket
$ws.Options.KeepAliveInterval=5000
$ct=[System.Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]$t.webSocketDebuggerUrl,$ct).Wait()
$payload=@{id=1;method='Runtime.evaluate';params=@{expression=$Expr;returnByValue=$true;awaitPromise=$true;userGesture=$true}}|ConvertTo-Json -Depth 8 -Compress
$bytes=[Text.Encoding]::UTF8.GetBytes($payload)
$seg=New-Object System.ArraySegment[byte] -ArgumentList @(,$bytes)
$ws.SendAsync($seg,[System.Net.WebSockets.WebSocketMessageType]::Text,$true,$ct).Wait()
$deadline=[DateTime]::UtcNow.AddMilliseconds($TimeoutMs);$buf=New-Object byte[] 4194304;$sb=New-Object System.Text.StringBuilder
while([DateTime]::UtcNow -lt $deadline){$segR=New-Object System.ArraySegment[byte] -ArgumentList @(,$buf);$task=$ws.ReceiveAsync($segR,$ct);if(-not $task.Wait(2000)){continue};$n=$task.Result.Count;[void]$sb.Append([Text.Encoding]::UTF8.GetString($buf,0,$n));if($task.Result.EndOfMessage -and $sb.Length -gt 0){try{$o=$sb.ToString()|ConvertFrom-Json;if($o.id -eq 1){break}}catch{}}}
$ws.Dispose();if($null -eq $o){Write-Output 'NO_RESPONSE';exit 2};if($o.result.exceptionDetails){Write-Output ('EXCEPTION: '+$o.result.exceptionDetails.text+' | '+$o.result.exceptionDetails.exception.description);exit 3};$v=$o.result.result.value;if($v -is [pscustomobject] -or $v -is [array]){$v|ConvertTo-Json -Depth 6}else{$v}