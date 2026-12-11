# 0.2-19 步骤1 判别实验编排器（A=FROSTIX -> C=PC-20260803HECV）
# 固定 H.264 / 8000kbps(视频口径) / 1920x1080@60，N 轮 x Seconds 秒，轮间 Cooldown 秒。
# 每轮保留：stdout/stderr 全量原始日志、ping 原始采样、MTU/路径快照；汇总写 CSV+MD。
# 用法：
#   冒烟： pwsh -NoProfile -ExecutionPolicy Bypass -File run-019-rounds.ps1 -RunName smoke -Rounds 1 -Seconds 20
#   正式： pwsh -NoProfile -ExecutionPolicy Bypass -File run-019-rounds.ps1 -RunName main20 -Rounds 20 -Seconds 45 -Cooldown 60
param(
  [string]$RunName   = 'main20',
  [int]$Rounds       = 20,
  [int]$Seconds      = 45,
  [int]$Cooldown     = 60,
  [string]$HostIp    = '10.126.126.22',
  [string]$Pin       = '1234',
  [string]$Web       = 'frostix:SunMoonLink2026',
  [string]$Codec     = 'h264',
  [int]$Bitrate      = 8000,
  [int]$Width        = 1920,
  [int]$Height       = 1080,
  [int]$Fps          = 60,
  [string]$SmcoreExe = 'D:\dev\SunMoonLink\core\build\Release\smcore.exe',
  [string]$OutDir    = 'D:\dev\SunMoonLink\docs\019-evidence'
)
$ErrorActionPreference = 'Continue'
$rawDir = Join-Path $OutDir 'raw'
New-Item -ItemType Directory -Force -Path $rawDir | Out-Null

function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Write-Output $line
  Add-Content -LiteralPath (Join-Path $OutDir ("{0}-console.log" -f $RunName)) -Value $line -Encoding utf8
}

function Get-EtAdapter {
  return Get-NetAdapter -ErrorAction SilentlyContinue |
    Where-Object { $_.InterfaceDescription -like '*easytier*' -or $_.Name -like 'et_*' } |
    Select-Object -First 1
}

function Get-Pmtu([string]$ip) {
  # DF 位二分/试探常见载荷；Windows ping 总 IP 包 = 载荷 + 28
  $sizes = @(1324,1320,1300,1280,1200,1000)
  $best = -1
  foreach ($s in $sizes) {
    $out = & ping.exe -n 1 -f -l $s -w 800 $ip 2>$null
    $txt = ($out -join "`n")
    if ($txt -match 'TTL=') { if ($s -gt $best) { $best = $s } }
  }
  return $best
}

function Save-PathSnapshot([string]$tag, [string]$roundTag, [switch]$SkipPmtu) {
  $path = Join-Path $rawDir ("{0}-{1}.path.txt" -f $RunName, $roundTag)
  $et = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'easytier*' } | Select-Object -First 1
  $etName = if ($et) { $et.ProcessName } else { '(none)' }
  $etPid  = if ($et) { $et.Id } else { 0 }
  $etAd = Get-EtAdapter
  $lines = @()
  $lines += "snapshot=$tag time=$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')"
  $lines += "easytier_proc=$etName pid=$etPid"
  if ($etAd) {
    $ip = Get-NetIPAddress -InterfaceIndex $etAd.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
    $lines += "et_adapter name=$($etAd.Name) desc=$($etAd.InterfaceDescription) status=$($etAd.Status) ifIndex=$($etAd.ifIndex) ipv4=$($ip.IPAddress)"
    $ni = Get-NetIPInterface -InterfaceIndex $etAd.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
    $lines += "et_nlmtu=$($ni.NlMtu) connectionState=$($ni.ConnectionState)"
    $st = Get-NetAdapterStatistics -Name $etAd.Name -ErrorAction SilentlyContinue
    if ($st) { $lines += "et_stats rxBytes=$($st.ReceivedBytes) txBytes=$($st.SentBytes) rxPkts=$($st.ReceivedPacketCount) txPkts=$($st.OutboundPacketCount)" }
  } else { $lines += "et_adapter=(not found)" }
  $physAll = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.Name -notlike 'et_*' -and $_.InterfaceDescription -notlike '*easytier*' -and $_.InterfaceDescription -notlike '*Loopback*' }
  foreach ($phys in $physAll) {
    $pni = Get-NetIPInterface -InterfaceIndex $phys.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
    $pip = Get-NetIPAddress -InterfaceIndex $phys.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty IPAddress
    $lines += ("phys_adapter name={0} desc={1} nlmtu={2} link={3} ipv4={4}" -f $phys.Name,$phys.InterfaceDescription,$pni.NlMtu,$phys.LinkSpeed,($pip -join ','))
  }
  if ($SkipPmtu) {
    $lines += "pmtu_df_payload=skipped(mid/post)"
  } else {
    $lines += "pmtu_df_payload_to_${HostIp}=$(Get-Pmtu $HostIp) (total_ip = payload+28)"
  }
  try {
    $dns = Resolve-DnsName -Name '225284.xyz' -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | Select-Object -First 3
    $lines += "relay_225284.xyz=" + (($dns | ForEach-Object { $_.IPAddress }) -join ',')
  } catch { $lines += "relay_225284.xyz=resolve-failed" }
  if ($etPid -gt 0) {
    $lines += "--- established TCP (easytier pid $etPid) ---"
    $tcp = Get-NetTCPConnection -OwningProcess $etPid -ErrorAction SilentlyContinue | Where-Object { $_.State -eq 'Established' }
    if ($tcp) { foreach ($c in $tcp) { $lines += ("TCP {0}:{1} -> {2}:{3}" -f $c.LocalAddress,$c.LocalPort,$c.RemoteAddress,$c.RemotePort) } }
    else { $lines += "(no established TCP)" }
    $lines += "--- UDP endpoints (easytier pid $etPid) ---"
    $udp = Get-NetUDPEndpoint -OwningProcess $etPid -ErrorAction SilentlyContinue
    if ($udp) { foreach ($u in $udp) { $lines += ("UDP {0}:{1}" -f $u.LocalAddress,$u.LocalPort) } }
    else { $lines += "(no UDP endpoint)" }
  }
  $lines | Set-Content -LiteralPath $path -Encoding utf8
  return $path
}

function Parse-Round([string]$stdoutPath, [int]$roundNo, [string]$pingPath, [string]$pathPath, [int]$exitCode) {
  $txt = ''
  if (Test-Path $stdoutPath) { $txt = [IO.File]::ReadAllText($stdoutPath, [Text.Encoding]::UTF8) }
  $r = [ordered]@{}
  $r.round = $roundNo
  $r.exit = $exitCode
  $r.start = $script:roundStart.ToString('yyyy-MM-dd HH:mm:ss')
  $r.end   = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')

  $m = [regex]::Match($txt, '协商结果:\s*(\d+)x(\d+)\s+(\d+)fps\s+(\S+)\s+请求\s+(\d+)\s*kbps（主机侧视频上限\s+(\d+)\s*kbps）')
  if ($m.Success) {
    $r.neg = ("{0}x{1} {2}fps {3} req{4} cap{5}" -f $m.Groups[1].Value,$m.Groups[2].Value,$m.Groups[3].Value,$m.Groups[4].Value,$m.Groups[5].Value,$m.Groups[6].Value)
  } else { $r.neg = 'NO-NEGOTIATION' }
  $r.ready = if ($txt -match '画面输出就绪') { 'yes' } else { 'no' }
  $m = [regex]::Match($txt, '已停止，共收到\s*(\d+)\s*帧')
  $r.frames = if ($m.Success) { [long]$m.Groups[1].Value } else { 0 }
  $m = [regex]::Match($txt, '冻结诊断汇总:\s*>\s*500ms\s*帧间隔\s*(\d+)\s*次，最大\s*(\d+)\s*ms，队列丢弃\s*(\d+)\s*帧')
  if ($m.Success) {
    $r.gap500 = [int]$m.Groups[1].Value
    $r.gapMaxMs = [int]$m.Groups[2].Value
    $r.dropped = [int]$m.Groups[3].Value
  } else {
    $r.gap500 = 0; $r.gapMaxMs = 0; $r.dropped = 0
  }
  # 逐 gap 明细（含墙钟与进程内 t）
  $gaps = [regex]::Matches($txt, '\[冻结诊断\s+([\d:]+)\s+t=(\d+)s\]\s*帧间隔\s*(\d+)\s*ms')
  $r.gapDetail = ($gaps | ForEach-Object { "{0} t={1}s {2}ms" -f $_.Groups[1].Value,$_.Groups[2].Value,$_.Groups[3].Value }) -join '; '
  # >=2s 心跳暂停/恢复（交叉验证）
  $stalls = [regex]::Matches($txt, '画面暂停：连续\s*([\d.]+)\s*秒')
  $recs   = [regex]::Matches($txt, '画面恢复：停顿\s*([\d.]+)\s*秒')
  $r.stall2s = $stalls.Count
  $r.recover2s = $recs.Count
  $r.stall2sList = ($stalls | ForEach-Object { $_.Groups[1].Value }) -join ','
  $r.recover2sList = ($recs | ForEach-Object { $_.Groups[1].Value }) -join ','
  # 最后一条 5s 统计
  $lastStat = [regex]::Matches($txt, '\[\s*(\d+)s\]\s*收到\s*(\d+)\s*帧\s*/\s*解码\s*(\d+)\s*/\s*显示\s*(\d+)\s*/.*?([\d.]+)\s*fps\s*/\s*渲染\s*([\d.]+)\s*ms\s*/\s*队列\s*(\d+)\s*\(峰值\s*(\d+)\)')
  if ($lastStat.Count -gt 0) {
    $l = $lastStat[$lastStat.Count-1]
    $r.lastStat = ("t{0}s recv{1} dec{2} show{3} {4}fps render{5}ms q{6}/pk{7}" -f $l.Groups[1].Value,$l.Groups[2].Value,$l.Groups[3].Value,$l.Groups[4].Value,$l.Groups[5].Value,$l.Groups[6].Value,$l.Groups[7].Value,$l.Groups[8].Value)
  } else { $r.lastStat = '-' }

  # ping 统计
  $pings = @()
  if (Test-Path $pingPath) {
    foreach ($line in Get-Content -LiteralPath $pingPath) {
      $parts = $line -split ','
      if ($parts.Count -ge 3 -and $parts[1] -eq 'OK') { $pings += [double]$parts[2] }
    }
  }
  if ($pings.Count -gt 0) {
    $r.pingN = $pings.Count
    $r.pingMin = [math]::Round(($pings | Measure-Object -Minimum).Minimum,1)
    $r.pingMax = [math]::Round(($pings | Measure-Object -Maximum).Maximum,1)
    $r.pingAvg = [math]::Round(($pings | Measure-Object -Average).Average,1)
    $jitter = 0.0
    for ($i=1; $i -lt $pings.Count; $i++) { $d = [math]::Abs($pings[$i]-$pings[$i-1]); if ($d -gt $jitter) { $jitter = $d } }
    $r.pingMaxJitter = [math]::Round($jitter,1)
    $r.pingLoss = 0
  } else {
    $r.pingN = 0; $r.pingMin='-'; $r.pingMax='-'; $r.pingAvg='-'; $r.pingMaxJitter='-'; $r.pingLoss='?'
  }
  # 丢包（超时数）
  if (Test-Path $pingPath) {
    $all = Get-Content -LiteralPath $pingPath
    $r.pingLoss = ($all | Where-Object { $_ -match ',TIMEOUT,' }).Count
  }

  # MTU / 路径（从快照文本提取）
  if (Test-Path $pathPath) {
    $pt = [IO.File]::ReadAllText($pathPath)
    $m = [regex]::Match($pt, 'et_nlmtu=(\d+)'); $r.etMtu = if ($m.Success) { $m.Groups[1].Value } else { '-' }
    $m = [regex]::Match($pt, 'pmtu_df_payload_to_[^=]*=(-?\d+)'); $r.pmtu = if ($m.Success) { $m.Groups[1].Value } else { '-' }
    $tcp = [regex]::Matches($pt, 'TCP\s+[\d.:]+\s*->\s*([\d.]+):(\d+)')
    $remotes = ($tcp | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique) -join ';'
    $r.tcpRemotes = $remotes
    $r.udpEndpoints = ([regex]::Matches($pt, 'UDP\s+[\d.:]+:(\d+)')).Count
  } else { $r.etMtu='-'; $r.pmtu='-'; $r.tcpRemotes='-'; $r.udpEndpoints='-' }
  return [pscustomobject]$r
}

# ---------- 宿主窗口（smcore --child-of 唯一呈现路径） ----------
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = "0.2-19 round host"
$form.Width = 1200; $form.Height = 720
$form.StartPosition = 'Manual'; $form.Left = 40; $form.Top = 40
$form.BackColor = [System.Drawing.Color]::FromArgb(18,18,20)
$form.Show()
[System.Windows.Forms.Application]::DoEvents()
$hwnd = '0x{0:X}' -f $form.Handle
Log "host hwnd=$hwnd  smcore=$SmcoreExe"

# 元信息
$meta = @()
$meta += "run=$RunName start=$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
$meta += "host=$HostIp codec=$Codec bitrate=$Bitrate(video) ${Width}x${Height}@${Fps} rounds=$Rounds sec=$Seconds cooldown=$Cooldown"
$meta += "smcore_lastwrite=$((Get-Item $SmcoreExe).LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))"
$meta += "git_head=$((git -C D:\dev\SunMoonLink rev-parse --short HEAD 2>$null))"
$meta += "smcore_sha256=$((Get-FileHash $SmcoreExe -Algorithm SHA256).Hash)"
$meta | Set-Content -LiteralPath (Join-Path $OutDir ("{0}-meta.txt" -f $RunName)) -Encoding utf8

$summary = New-Object System.Collections.ArrayList
for ($i=1; $i -le $Rounds; $i++) {
  $tag = "{0}-round-{1:D2}" -f $RunName, $i
  $outLog = Join-Path $rawDir ($tag + '.stdout.log')
  $errLog = Join-Path $rawDir ($tag + '.stderr.log')
  $pingLog = Join-Path $rawDir ($tag + '.ping.log')
  $pathLog = Join-Path $rawDir ($tag + '.path.txt')
  Remove-Item $outLog,$errLog,$pingLog -ErrorAction SilentlyContinue

  $script:roundStart = Get-Date
  Log "===== round $i/$Rounds 开始 $($script:roundStart.ToString('HH:mm:ss')) ====="
  Save-PathSnapshot 'pre' ("round-{0:D2}-pre" -f $i) | Out-Null

  $smArgs = @(
    '--host',$HostIp,'--pin',$Pin,'--web',$Web,
    '--child-of',$hwnd,'--slot-rect','20,20,1120,630',
    '--width',"$Width",'--height',"$Height",'--fps',"$Fps",
    '--bitrate',"$Bitrate",'--bitrate-video',
    '--seconds',"$Seconds",'--codec',$Codec
  )
  $p = Start-Process -FilePath $SmcoreExe -ArgumentList $smArgs -PassThru `
        -RedirectStandardOutput $outLog -RedirectStandardError $errLog
  Log "smcore pid=$($p.Id) args=$($smArgs -join ' ')"

  $ping = New-Object System.Net.NetworkInformation.Ping
  $lastPing = Get-Date
  $snap15 = $false; $snap30 = $false
  $killDeadline = (Get-Date).AddSeconds($Seconds + 20)
  while (-not $p.HasExited) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 100
    $now = Get-Date
    if (($now - $lastPing).TotalSeconds -ge 1) {
      $lastPing = $now
      try {
        $pr = $ping.Send($HostIp, 1000)
        if ($pr.Status -eq 'Success') { Add-Content -LiteralPath $pingLog -Value ("{0},OK,{1}" -f $now.ToString('HH:mm:ss.fff'), $pr.RoundtripTime) -Encoding utf8 }
        else { Add-Content -LiteralPath $pingLog -Value ("{0},TIMEOUT,0" -f $now.ToString('HH:mm:ss.fff')) -Encoding utf8 }
      } catch { Add-Content -LiteralPath $pingLog -Value ("{0},TIMEOUT,0" -f $now.ToString('HH:mm:ss.fff')) -Encoding utf8 }
    }
    $el = ($now - $script:roundStart).TotalSeconds
    if (-not $snap15 -and $el -ge 15) { Save-PathSnapshot 'mid15' ("round-{0:D2}-mid15" -f $i) -SkipPmtu | Out-Null; $snap15=$true }
    if (-not $snap30 -and $el -ge 30) { Save-PathSnapshot 'mid30' ("round-{0:D2}-mid30" -f $i) -SkipPmtu | Out-Null; $snap30=$true }
    if ($now -gt $killDeadline) { Log "round $i 超时未退出，Kill"; try { $p.Kill() } catch {}; break }
  }
  $p.WaitForExit(5000) | Out-Null
  $code = $p.ExitCode
  Start-Sleep -Milliseconds 800
  Save-PathSnapshot 'post' ("round-{0:D2}-post" -f $i) -SkipPmtu | Out-Null
  # 合并 pre/mid/post 到本轮 path.txt（保留全部原始快照，不删）
  $merged = Join-Path $rawDir ($tag + '.path.txt')
  Get-ChildItem $rawDir -Filter ("{0}-round-{1:D2}-*.path.txt" -f $RunName,$i) | Sort-Object Name |
    ForEach-Object { Add-Content -LiteralPath $merged -Value ("`n########## " + $_.Name + " ##########") -Encoding utf8; Add-Content -LiteralPath $merged -Value ([IO.File]::ReadAllText($_.FullName)) -Encoding utf8 }

  $row = Parse-Round $outLog $i $pingLog $merged $code
  [void]$summary.Add($row)
  $summary | Export-Csv -LiteralPath (Join-Path $OutDir ("{0}-summary.csv" -f $RunName)) -NoTypeInformation -Encoding UTF8
  Log ("round {0} 结束 exit={1} ready={2} frames={3} gap500={4} max={5}ms drop={6} stall2s={7} rec2s={8} pingMax={9} jit={10} loss={11} etMtu={12} pmtu={13} tcp={14}" -f `
    $i,$code,$row.ready,$row.frames,$row.gap500,$row.gapMaxMs,$row.dropped,$row.stall2s,$row.recover2s,$row.pingMax,$row.pingMaxJitter,$row.pingLoss,$row.etMtu,$row.pmtu,$row.tcpRemotes)

  if ($i -lt $Rounds) {
    Log "轮间冷却 $Cooldown 秒 ..."
    Start-Sleep -Seconds $Cooldown
  }
}

# MD 汇总
$md = Join-Path $OutDir ("{0}-summary.md" -f $RunName)
$cols = @('round','exit','ready','frames','gap500','gapMaxMs','dropped','stall2s','recover2s','pingN','pingMin','pingMax','pingAvg','pingMaxJitter','pingLoss','etMtu','pmtu','tcpRemotes','neg','lastStat','gapDetail','stall2sList','recover2sList')
$lines = @()
$lines += "# 0.2-19 判别实验 $RunName 汇总（A->C，H.264 8000kbps 1080p60，$Rounds 轮 x ${Seconds}s）"
$lines += ""
$lines += "| " + ($cols -join ' | ') + " |"
$lines += "|" + (($cols | ForEach-Object { '---' }) -join '|') + "|"
foreach ($r in $summary) {
  $vals = $cols | ForEach-Object { $v = $r.$_; if ($null -eq $v -or "$v" -eq '') { '-' } else { ("$v" -replace '\|','/') } }
  $lines += "| " + ($vals -join ' | ') + " |"
}
$lines | Set-Content -LiteralPath $md -Encoding utf8
Log "全部完成，汇总：$md"
$form.Close()
