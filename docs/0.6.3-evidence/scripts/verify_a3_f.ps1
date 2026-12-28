# 0.6.3-A3 acceptance f (hotkey parsing consistency, per category on real machine):
# for each key expression: open settings -> hotkey -> release-mouse row -> physically press -> save ->
# start stream to A machine -> physically press again -> check core log triggers release -> press again to restore ->
# stop with default Ctrl+Alt+Shift+Q. Writes JSON summary to logs/0.6.3-A3_f_parsing.json.
$ErrorActionPreference = 'Stop'
$root = 'D:\dev\SunMoonLink'
$cdp = Join-Path $root 'docs\0.6.3-evidence\scripts\cdp.js'
$ui  = Join-Path $root 'docs\0.6.3-evidence\scripts\ui_click.js'
$foc = Join-Path $root 'docs\0.6.3-evidence\scripts\focus_electron.ps1'
$key = Join-Path $root 'docs\0.6.3-evidence\scripts\send_key_a3.ps1'
$sk  = Join-Path $root 'docs\0.6.3-evidence\scripts\send_keys.ps1'
$outJson = Join-Path $root 'docs\0.6.3-evidence\logs\0.6.3-A3_f_parsing.json'

function Eval-Obj([string]$js) {
  $raw = (& node $cdp eval $js) -join "`n"
  return ($raw | ConvertFrom-Json)
}
function Click([string]$selector) {
  & node $ui $selector | Out-Null
}
function Log-Of([string]$k) {
  return (Join-Path $root "core\build\stream-ui.$k.log")
}

$cases = @(
  @{ label='F1';           send='F1';           expect='F1' },
  @{ label='F12';          send='F12';          expect='F12' },
  @{ label='F24';          send='F24';          expect='F24' },
  @{ label='numpad 0';     send='NUMPAD0';      expect='小键盘 0' },
  @{ label='numpad 5';     send='NUMPAD5';      expect='小键盘 5' },
  @{ label='numpad 9';     send='NUMPAD9';      expect='小键盘 9' },
  @{ label='numpad Enter'; send='NUMPADENTER';  expect='Enter' },
  @{ label='space';        send='SPACE';        expect='空格' },
  @{ label='Caps Lock';    send='CAPSLOCK';     expect='Caps Lock' },
  @{ label='single F9';    send='F9';           expect='F9' },
  @{ label='Ctrl+Shift+F5';send='CTRL+SHIFT+F5';expect='Ctrl + Shift + F5' }
)

$results = @()
foreach ($c in $cases) {
  Write-Host "=== $($c.label) ==="
  # 1. settings -> hotkey, open release-mouse recorder (real mouse)
  Eval-Obj "document.querySelector('[data-act=nav][data-view=settings]').click(); 1" | Out-Null
  Eval-Obj "document.querySelector('[data-act=setnav][data-k=hotkey]').click(); 1" | Out-Null
  Start-Sleep -Milliseconds 300
  Click "#main .panel [data-act=keyEdit][data-k=keyRelease]"
  & $foc | Out-Null
  & $key -Keys $c.send | Out-Null
  Start-Sleep -Milliseconds 350
  $pre = Eval-Obj "({shown:(document.getElementById('keyShown')||{}).textContent||'', dlg:!!document.querySelector('#keybox.show'), cur:S.opts.keyRelease||''})"
  Click "#keybox [data-act=keySave]"
  Start-Sleep -Milliseconds 500
  $afterSave = Eval-Obj "({rel:S.opts.keyRelease||'', dlg:!!document.querySelector('#keybox.show')})"
  $cfg = Get-Content "$env:APPDATA\SunMoonLink\config.json" -Raw | ConvertFrom-Json
  $cfgRel = if ($cfg.opts.keyRelease) { $cfg.opts.keyRelease } else { '' }

  # 2. start stream to A machine
  Eval-Obj "document.querySelector('[data-act=nav][data-view=host]').click(); 1" | Out-Null
  Click "[data-act=device][data-id='dev_1798293660603_0']"
  Click "[data-act=stream]"
  $tabKey = $null
  for ($i=0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    $st = Eval-Obj "({tabs:S.tabs.length, sess:VIDEO.sessions.size, key:(S.tabs[0]?sessKeyOf(S.tabs[0].id):'')})"
    if ($st.sess -ge 1 -and $st.key) { $tabKey = $st.key; break }
  }
  if (-not $tabKey) { throw "stream did not mount for $($c.label)" }
  $log = Log-Of $tabKey
  $ready = $false
  for ($i=0; $i -lt 40; $i++) {
    if (Test-Path $log) {
      $txt = Get-Content $log -Raw -ErrorAction SilentlyContinue
      if ($txt -match '输入线程已启动') { $ready = $true; break }
    }
    Start-Sleep -Milliseconds 500
  }
  Start-Sleep -Milliseconds 800

  # 3. physically press the saved key while streaming
  & $foc | Out-Null
  & $key -Keys $c.send | Out-Null
  Start-Sleep -Milliseconds 1100
  $txt1 = Get-Content $log -Raw
  $triggered = $txt1 -match ("input: 快捷键 " + [regex]::Escape($c.expect) + " -> 强制释放鼠标")
  # 4. press again to restore capture
  & $key -Keys $c.send | Out-Null
  Start-Sleep -Milliseconds 900
  $txt2 = Get-Content $log -Raw
  $restored = $txt2 -match ("input: 快捷键 " + [regex]::Escape($c.expect) + "（再次按下）")

  # 5. stop with default stop hotkey (should close tab without reconnect)
  & $sk -Keys 'CTRL+ALT+SHIFT+Q' | Out-Null
  Start-Sleep -Seconds 2
  $afterStop = Eval-Obj "({tabs:S.tabs.length, sess:VIDEO.sessions.size})"

  $row = [ordered]@{
    label = $c.label
    physical = $c.send
    preview = $pre.shown
    previewOk = ($pre.shown -eq $c.expect)
    dialogStillOpenAfterPress = $pre.dlg
    savedInPage = $afterSave.rel
    savedInConfig = $cfgRel
    saveOk = (($afterSave.rel -eq $c.expect) -and ($cfgRel -eq $c.expect))
    streamTab = $tabKey
    coreReady = $ready
    triggered = $triggered
    restored = $restored
    stopped = ($afterStop.tabs -eq 0 -and $afterStop.sess -eq 0)
  }
  $results += $row
  Write-Host ("  preview={0} save={1} trigger={2} restore={3} stop={4} tab={5}" -f $pre.shown, $row.saveOk, $triggered, $restored, $row.stopped, $tabKey)
}
$results | ConvertTo-Json -Depth 5 | Set-Content -Path $outJson -Encoding UTF8
Write-Host "WROTE $outJson"