; SunMoonLink 一体包安装脚本（electron-builder NSIS include）
;
; 分工：
;   安装器（这里）只负责三件事 —— 检测已有服务并提示替换、调 PowerShell 做系统改动、装完记住安装目录
;   真正的系统改动（服务/防火墙/配置种子）都在 resources\host-setup.ps1 里，卸载在 host-teardown.ps1
;   这样引号、等待、重试这些容易出错的事不用挤在 NSIS 命令串里

!include "LogicLib.nsh"
!include "MUI2.nsh"

!define SML_SERVICE "SunshineService"

; 0.3-33：外部程序一律用绝对路径（$SYSDIR），不再写裸名字。
; 现场复现：PATH 不含 System32 的 shell 里启动安装/卸载器，nsExec 里裸写的 powershell.exe /
; taskkill.exe 会 ENOENT —— setup/teardown 被静默跳过：装完没有 install-log，卸载时服务没停、
; 日志没落，卸载流程却照样跑完并显示成功。破坏性操作不许这样静默失败。
; 0.3-41：NSIS 是 32 位进程，$SYSDIR 落在 SysWOW64 —— 那里调起来的 PowerShell 也是 32 位，
; 它眼里的 C:\Windows\System32 被重定向到 SysWOW64，而 SysWOW64 没有 pnputil.exe（64 位专有工具），
; 于是 host-teardown.ps1 在 pnputil 上 FATAL 中止（exit 5），升级时用户看到
; 「Failed to uninstall old application files」并反复重试。所以这里改用 Sysnative 路径，
; 拿到的是真正的 64 位 PowerShell（Sysnative 只对 32 位进程可见，指向真 System32）。
; 注：这不是补 $env:PATH，PATH 只是被绕开的隐患，路径直接从系统目录取。
!define SML_PSEXE "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"

; ---------- 小工具：跑一条命令，把输出留在 $0 里（命令里不许出现单引号） ----------
!macro SML_RUN_PS COMMAND
  nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -Command "${COMMAND}"'
  Pop $9          ; 退出码
  Pop $0          ; 输出
!macroend

; ---------- 小工具：读某个 exe 的版本号（落临时 ps1 再执行，避开 NSIS 引号打架） ----------
!macro SML_GET_VER RAWPATH
  StrCpy $4 "$TEMP\sml_getver.ps1"
  FileOpen $5 "$4" w
  FileWrite $5 "param([string]$$raw)$\r$\n"
  FileWrite $5 "$$p = $$raw.Trim([char]34)$\r$\n"
  FileWrite $5 "$$d = Split-Path -Parent $$p$\r$\n"
  FileWrite $5 "$$x = ''$\r$\n"
  FileWrite $5 "$$c1 = Join-Path (Split-Path -Parent $$d) 'sunshine.exe'$\r$\n"
  FileWrite $5 "$$c2 = Join-Path $$d 'sunshine.exe'$\r$\n"
  FileWrite $5 "$$c3 = $$p$\r$\n"
  FileWrite $5 "foreach ($$c in @($$c1,$$c2,$$c3)) { if ($$x -eq '' -and (Test-Path -LiteralPath $$c)) { $$x = $$c } }$\r$\n"
  FileWrite $5 "if ($$x -eq '') { exit 1 }$\r$\n"
  FileWrite $5 "$$v = (Get-Item -LiteralPath $$x -ErrorAction SilentlyContinue).VersionInfo.ProductVersion$\r$\n"
  FileWrite $5 "if (-not $$v) { exit 1 }$\r$\n"
  FileWrite $5 "Write-Output $$v$\r$\n"
  FileClose $5
  nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$4" ${RAWPATH}'
  Pop $9
  Pop $0
!macroend

; ---------- 0.3-41 升级夹具：给旧版磁盘上的 host-teardown.ps1 打「Sysnative 兜底」补丁 ----------
; 为什么必须有这一步：升级时 electron-builder 跑的是【旧安装目录里的那份卸载器】，它调的也是
; 【磁盘上那份旧 host-teardown.ps1】。只把新安装器改成 64 位 PowerShell 救不了这一步 ——
; 旧卸载器仍在 32 位上下文里跑旧脚本，System32 被重定向到 SysWOW64，pnputil.exe 不存在，
; 脚本 FATAL 中止（exit 5），用户看到「Failed to uninstall old application files」。
; 这里在 .onInit（旧卸载器启动之前）把旧脚本就地修补一处：把
;     $sys32 = Join-Path $env:SystemRoot 'System32'
; 换成「有 Sysnative 就用 Sysnative，否则用 System32」，其余一字不动，原文件备份为 *.bak-smlpre。
; 旧版跑完会连同安装目录一起被删掉，安装完成后新包自己的脚本顶上。
; 退出码：0 = 已修补或本来就打好；2 = 旧包缺脚本；3 = 旧脚本里找不到那一行（版本不认识）
; 注意：这段 ps1 是纯 ASCII 且只用单引号，避开 NSIS 的引号/编码地雷。
!macro SML_PATCH_OLD_TEARDOWN
  StrCpy $6 "$TEMP\sml-prepatch-teardown.ps1"
  FileOpen $5 "$6" w
  FileWrite $5 "param([string]$$Path)$\r$\n"
  FileWrite $5 "$$ErrorActionPreference = 'Stop'$\r$\n"
  FileWrite $5 "$$p = $$Path.Trim([char]34)$\r$\n"
  FileWrite $5 "if (-not (Test-Path -LiteralPath $$p)) { exit 2 }$\r$\n"
  FileWrite $5 "$$text = [System.IO.File]::ReadAllText($$p, [System.Text.Encoding]::UTF8)$\r$\n"
  FileWrite $5 "if ($$text.Length -gt 0 -and [int][char]$$text[0] -eq 0xFEFF) { $$text = $$text.Substring(1) }$\r$\n"
  FileWrite $5 "if ($$text.Contains('Sysnative')) { exit 0 }$\r$\n"
  FileWrite $5 "$$q = [char]39$\r$\n"
  FileWrite $5 "$$old = '$$sys32 = Join-Path $$env:SystemRoot ' + $$q + 'System32' + $$q$\r$\n"
  FileWrite $5 "$$new = '$$sys32 = if (Test-Path -LiteralPath (Join-Path $$env:SystemRoot ' + $$q + 'Sysnative' + $$q + ')) { Join-Path $$env:SystemRoot ' + $$q + 'Sysnative' + $$q + ' } else { Join-Path $$env:SystemRoot ' + $$q + 'System32' + $$q + ' }'$\r$\n"
  FileWrite $5 "if (-not $$text.Contains($$old)) { exit 3 }$\r$\n"
  FileWrite $5 "Copy-Item -LiteralPath $$p -Destination ($$p + '.bak-smlpre') -Force$\r$\n"
  FileWrite $5 "$$text = $$text.Replace($$old, $$new)$\r$\n"
  FileWrite $5 "[System.IO.File]::WriteAllText($$p, $$text, (New-Object System.Text.UTF8Encoding($$true)))$\r$\n"
  FileWrite $5 "exit 0$\r$\n"
  FileClose $5
  nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$6" $\"$INSTDIR\resources\host-teardown.ps1$\"'
  Pop $9
  Pop $0
!macroend

; ---------- 0.7-F-R 升级快照：旧卸载器运行前捕获 HKLM\SOFTWARE\SunMoonLink\Vdd ----------
; 为什么必须有这一步：真实 NSIS 升级时，旧版卸载器先跑并清掉旧 MTT 的记录/设备/驱动包/oem/旧 VddAssistant，
; 新 host-setup.ps1 启动时 HKLM 记录已空，读不到旧记录就无法判断 sunshine.conf 里的 output_name
; 是否来自本程序旧装的 MTT。customInit 在旧卸载器启动之前运行，是唯一还能读到旧记录的时机。
; 规则：每次先删陈旧快照；无记录不写快照；有记录时必须是 InfName=MttVDD.inf、Source/Stage 非 external，
; 且旧设备（Root\MttVDD）/驱动包（INF 内容含 MttVDD）/监视器节点至少一项仍存在可证明归属，
; 才写 LegacyMttOurs=true 的快照；external/未知/新 ours Zako 只写 LegacyMttOurs=false（host-setup 忽略）。
; 快照固定落 %ProgramData%\SunMoonLink\upgrade-vdd-snapshot.json，host-setup.ps1 读完即删。
; 注意：这段 ps1 是纯 ASCII 且只用单引号，避开 NSIS 的引号/编码地雷。
; NSIS 3.0.4 没有 $PROGRAMDATA 内置变量，用 $WINDIR\..\ProgramData 得到系统盘 ProgramData（与 host-setup 的 $env:ProgramData 同处）。
!define SML_VDD_SNAPSHOT "$WINDIR\..\ProgramData\SunMoonLink\upgrade-vdd-snapshot.json"
!macro SML_CAPTURE_VDD_SNAPSHOT
  StrCpy $6 "$TEMP\sml-capture-vdd.ps1"
  FileOpen $5 "$6" w
  FileWrite $5 "param([string]$$SnapshotPath)$\r$\n"
  FileWrite $5 "$$ErrorActionPreference = 'Stop'$\r$\n"
  FileWrite $5 "try {$\r$\n"
  FileWrite $5 "  if (Test-Path -LiteralPath $$SnapshotPath) { Remove-Item -LiteralPath $$SnapshotPath -Force -ErrorAction SilentlyContinue }$\r$\n"
  FileWrite $5 "  $$dir = Split-Path -Parent $$SnapshotPath$\r$\n"
  FileWrite $5 "  if (-not (Test-Path -LiteralPath $$dir)) { New-Item -ItemType Directory -Force -Path $$dir | Out-Null }$\r$\n"
  FileWrite $5 "  $$rec = @{}$\r$\n"
  FileWrite $5 "  $$base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)$\r$\n"
  FileWrite $5 "  $$k = $$base.OpenSubKey('SOFTWARE\SunMoonLink\Vdd', $$false)$\r$\n"
  FileWrite $5 "  if ($$k) { foreach ($$n in $$k.GetValueNames()) { $$rec[$$n] = $$k.GetValue($$n) }; $$k.Close() }$\r$\n"
  FileWrite $5 "  $$base.Close()$\r$\n"
  FileWrite $5 "  if ($$rec.Count -eq 0) { exit 0 }$\r$\n"
  FileWrite $5 "  $$legacy = $$false; $$reason = ''$\r$\n"
  FileWrite $5 "  $$src = [string]$$rec['Source']; $$stage = [string]$$rec['Stage']; $$inf = [string]$$rec['InfName']$\r$\n"
  FileWrite $5 "  if (($$src -ieq 'external') -or ($$stage -ieq 'external')) { $$reason = 'external-source-or-stage' }$\r$\n"
  FileWrite $5 "  elseif ($$inf -ine 'MttVDD.inf') { $$reason = 'not-mttvdd-inf' }$\r$\n"
  FileWrite $5 "  else {$\r$\n"
  FileWrite $5 "    $$proof = @()$\r$\n"
  FileWrite $5 "    $$devId = [string]$$rec['DeviceInstanceId']$\r$\n"
  FileWrite $5 "    if ($$devId) {$\r$\n"
  FileWrite $5 "      $$ent = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { [string]$$_.PNPDeviceID -ieq $$devId })$\r$\n"
  FileWrite $5 "      if ($$ent.Count -gt 0 -and (@($$ent[0].HardwareID) | Where-Object { $$_ -ieq 'Root\MttVDD' }).Count -gt 0) { $$proof += 'device-root-mttvdd' }$\r$\n"
  FileWrite $5 "    }$\r$\n"
  FileWrite $5 "    $$pub = [string]$$rec['PublishedName']$\r$\n"
  FileWrite $5 "    if ($$pub) {$\r$\n"
  FileWrite $5 "      $$p = Join-Path $$env:SystemRoot ('INF\' + $$pub)$\r$\n"
  FileWrite $5 "      if (Test-Path -LiteralPath $$p) { try { $$txt = [IO.File]::ReadAllText($$p); if ($$txt -match '(?i)MttVDD') { $$proof += 'published-inf-mttvdd' } } catch { } }$\r$\n"
  FileWrite $5 "    }$\r$\n"
  FileWrite $5 "    foreach ($$kid in @($$rec['MonitorInstanceIds'] | Where-Object { $$_ })) {$\r$\n"
  FileWrite $5 "      $$d = @(Get-PnpDevice -InstanceId $$kid -ErrorAction SilentlyContinue)$\r$\n"
  FileWrite $5 "      if ($$d.Count -gt 0) { $$proof += ('monitor-node:' + $$kid) }$\r$\n"
  FileWrite $5 "    }$\r$\n"
  FileWrite $5 "    if ($$proof.Count -gt 0) { $$legacy = $$true; $$reason = 'proof=' + ($$proof -join ',') }$\r$\n"
  FileWrite $5 "    else { $$reason = 'no-live-proof-device-package-monitor' }$\r$\n"
  FileWrite $5 "  }$\r$\n"
  FileWrite $5 "  $$obj = [ordered]@{ SnapshotSchema = 1; LegacyMttOurs = $$legacy; Reason = $$reason; CapturedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'); CapturedBy = 'SunMoonLink installer customInit (0.7-F-R)'; Record = $$rec }$\r$\n"
  FileWrite $5 "  [IO.File]::WriteAllText($$SnapshotPath, ($$obj | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($$false)))$\r$\n"
  FileWrite $5 "  exit 0$\r$\n"
  FileWrite $5 "} catch {$\r$\n"
  FileWrite $5 "  try {$\r$\n"
  FileWrite $5 "    $$err = @{ SnapshotSchema = 1; LegacyMttOurs = $$false; Reason = ('capture-error: ' + $$_.Exception.Message); CapturedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'); CapturedBy = 'SunMoonLink installer customInit (0.7-F-R)'; Record = @{} }$\r$\n"
  FileWrite $5 "    [IO.File]::WriteAllText($$SnapshotPath, ($$err | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($$false)))$\r$\n"
  FileWrite $5 "  } catch { }$\r$\n"
  FileWrite $5 "  exit 0$\r$\n"
  FileWrite $5 "}$\r$\n"
  FileClose $5
  nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$6" $\"${SML_VDD_SNAPSHOT}$\"'
  Pop $9
  Pop $0
!macroend

; ---------- 安装前：检测 + 提示 ----------
!macro customInit
  ; 0.3-33：PowerShell 找不到就别装 —— 服务、防火墙全靠它，装出个半成品比直接失败更糟。
  ; 0.3-41：这里必须是 64 位 PowerShell（Sysnative），32 位那套会把 System32 看成 SysWOW64。
  ; $SYSDIR 是系统目录，与 PATH 无关；这里先校验，缺了就停下并返回非零。
  ${IfNot} ${FileExists} "${SML_PSEXE}"
    MessageBox MB_ICONSTOP|MB_OK "找不到 64 位 PowerShell：$\r$\n${SML_PSEXE}$\r$\n$\r$\n没有它配不了核心服务、装不了/卸不掉虚拟显示驱动，安装已中止（系统未做任何改动）。" /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}

  ; 0.7-F-R：旧卸载器启动之前先捕获旧 VDD 记录快照（升级时迁移旧 output_name 的唯一时机）。
  ; 全新安装/无旧记录不会有有效快照；每次先清陈旧快照，避免旧文件误触发迁移。
  ; 捕获失败不中止安装（最坏情况退回没有快照的旧行为），失败原因会写进快照 Reason 由 host-setup 记录。
  !insertmacro SML_CAPTURE_VDD_SNAPSHOT

  ; 0.3-41：覆盖安装前先修好【旧版磁盘上的那份 teardown 脚本】，否则旧卸载器一定会卡在 pnputil 上。
  ; 全新安装时 $INSTDIR 下没有这个文件，整个分支跳过。
  ${If} ${FileExists} "$INSTDIR\resources\host-teardown.ps1"
    !insertmacro SML_PATCH_OLD_TEARDOWN
    ${If} $9 == 2
      MessageBox MB_ICONSTOP|MB_OK "升级已中止：旧版安装目录里没有卸载脚本。$\r$\n$\r$\n路径：$INSTDIR\resources\host-teardown.ps1$\r$\n旧版卸载器会因此失败，继续装会留下半新半旧的文件和服务。$\r$\n$\r$\n请先在「设置 - 应用」里手工卸载旧版 SunMoonLink，再装本包。" /SD IDOK
      SetErrorLevel 3
      Quit
    ${ElseIf} $9 == 3
      MessageBox MB_ICONSTOP|MB_OK "升级已中止：认不出旧版的卸载脚本（找不到要修的那一行）。$\r$\n$\r$\n路径：$INSTDIR\resources\host-teardown.ps1$\r$\n旧版卸载器仍会在 32 位上下文里找不到 pnputil.exe，升级必然失败。$\r$\n$\r$\n请先在「设置 - 应用」里手工卸载旧版 SunMoonLink，再装本包。" /SD IDOK
      SetErrorLevel 3
      Quit
    ${ElseIf} $9 != 0
      MessageBox MB_ICONSTOP|MB_OK "升级已中止：修补旧版卸载脚本失败（退出码 $9）。$\r$\n$\r$\n脚本：$TEMP\sml-prepatch-teardown.ps1$\r$\n系统未做任何改动，可以重试；仍然不行就先把旧版手工卸载再装。" /SD IDOK
      SetErrorLevel 3
      Quit
    ${EndIf}
  ${EndIf}

  ; 覆盖安装前必须先结束客户端：electron-builder 在 customInit 之后才释放文件，
  ; 不杀进程会因 SunMoonLink.exe 被占用导致退出码 2、主程序时间戳/版本不更新。
  ; 必须放在最前面：下面的 sunshine 进程探测也不能读到被占用的脏路径。
  ; taskkill 找不到进程时返回非 0，Pop 掉即可，不影响后续。
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM SunMoonLink.exe /F /T'
  Pop $9
  Pop $0

  ; 0.3-41 T0-4：覆盖安装前必须先停掉虚拟显示助手服务，否则
  ; $INSTDIR\resources\vdd-assistant\VddAssistant.exe 被占用，文件替换会失败。
  ; 全新安装时服务不存在，下面的 stop 返回非 0 是正常的，不影响流程。
  !insertmacro SML_RUN_PS "if (Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue) { Stop-Service -Name 'SMLVddAssistant' -Force -ErrorAction SilentlyContinue; 1..40 | ForEach-Object { if ((Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue).Status -eq 'Stopped') { break }; Start-Sleep -Milliseconds 300 } }"
  Pop $9
  Pop $0

  ReadRegStr $1 HKLM "SYSTEM\CurrentControlSet\Services\${SML_SERVICE}" "ImagePath"

  ${If} $1 == ""
    ; 注册表里没有服务，再看看有没有别的地方装的 sunshine.exe 正在跑
    !insertmacro SML_RUN_PS "(Get-Process sunshine,sunshinesvc -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)"
    ${If} $0 != ""
      StrCpy $1 $0
    ${EndIf}
  ${EndIf}

  ${If} $1 != ""
    ; 取版本，拼一句人能看懂的话
    !insertmacro SML_GET_VER $1
    StrCpy $3 $0
    ${If} $3 == ""
      StrCpy $3 "(读不到版本号)"
    ${EndIf}

    ${IfNot} ${Silent}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION \
        "这台机器上已经有一套 Sunshine 在运行：$\r$\n$\r$\n路径：$1$\r$\n版本：$3$\r$\n$\r$\n继续安装将替换现有的 Sunshine 服务（服务名 ${SML_SERVICE}），$\r$\n原来的程序文件不会被删除，服务会改为指向 SunMoonLink 自带的 core。$\r$\n$\r$\n替换前会把原服务的注册表项和 sc qc 输出备份到安装目录下的 backup 目录。$\r$\n$\r$\n要继续吗？" \
        IDOK sml_continue

      Abort
      sml_continue:
    ${EndIf}
  ${EndIf}
!macroend

; ---------- 安装后：交给 host-setup.ps1 做（备份 → 服务 → 配置种子 → 防火墙） ----------
!macro customInstall
  nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $\"$INSTDIR\resources\host-setup.ps1$\" -InstallDir $\"$INSTDIR$\" -ServiceName ${SML_SERVICE}'
  Pop $9
  Pop $0
  ${If} $9 != 0
    ; 0.3-33：setup 失败不再「安装继续」。没配好服务 = 装了个看着能开、其实连不上的半成品；
    ; 停下并明确报错（静默安装同样返回非零，不弹窗硬等）。
    MessageBox MB_ICONSTOP|MB_OK "核心服务没配好（退出码 $9），安装已中止。$\r$\n$\r$\n细节看 $INSTDIR\backup\install-log.txt" /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}

  ; 记住安装目录，Electron 侧据此定位 core 与服务
  WriteRegStr HKCU "Software\SunMoonLink" "InstallDir" "$INSTDIR"

  ; customInit 已把旧客户端杀掉，这里装完把新版拉起来，避免用户装完发现程序没了。
  ; 单实例锁会让重复启动聚焦到已有窗口，所以即使向导结束页也勾选了启动也不会开两份。
  Exec '"$INSTDIR\SunMoonLink.exe"'
!macroend

; ---------- 卸载前：先把客户端进程结束掉（托盘常驻的应用自己不会退） ----------
!macro customUnInit
  ; 0.3-33：PowerShell 找不到就别开始卸载 —— teardown 全靠它（停/删服务、删防火墙规则）。
  ; 0.3-41：必须是 64 位 PowerShell（Sysnative）。32 位上下文里 System32 被看成 SysWOW64，
  ; 那里没有 pnputil.exe，teardown 会在第一步就 FATAL 中止，卸载等于什么都没做。
  ${IfNot} ${FileExists} "${SML_PSEXE}"
    MessageBox MB_ICONSTOP|MB_OK "找不到 64 位 PowerShell：$\r$\n${SML_PSEXE}$\r$\n$\r$\n没有它停不了服务、删不了防火墙规则、卸不掉虚拟显示驱动，卸载已中止（什么都没删）。" /SD IDOK
    SetErrorLevel 5
    Quit
  ${EndIf}
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM SunMoonLink.exe /F /T'
  Pop $9
  Pop $0

  ; 0.3-41 T0-4：覆盖安装前必须先停掉虚拟显示助手服务，否则
  ; $INSTDIR\resources\vdd-assistant\VddAssistant.exe 被占用，文件替换会失败。
  ; 全新安装时服务不存在，下面的 stop 返回非 0 是正常的，不影响流程。
  !insertmacro SML_RUN_PS "if (Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue) { Stop-Service -Name 'SMLVddAssistant' -Force -ErrorAction SilentlyContinue; 1..40 | ForEach-Object { if ((Get-Service -Name 'SMLVddAssistant' -ErrorAction SilentlyContinue).Status -eq 'Stopped') { break }; Start-Sleep -Milliseconds 300 } }"
  Pop $9
  Pop $0
!macroend

; ---------- 卸载：问配置 → 交给 host-teardown.ps1 ----------
!macro customUnInstall
  ; 开机自启由应用侧 app.setLoginItemSettings 写在 HKCU Run。
  ; 实测 Electron 45 的键名是 electron.app.<产品名>（electron.app.SunMoonLink），
  ; 同时兼容 0.9.x 旧版裸键名 SunMoonLink，卸载时两个都清，避免残留僵尸项。
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.SunMoonLink"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SunMoonLink"

  ; 0.3-27：用户亲手点卸载时，默认项是「彻底删除」。
  ; 0.3-29：静默卸载（/S，无人值守 —— 覆盖安装/升级时旧版卸载器就是这样被调起来的）
  ;         默认改成「保留配置」：静默卸载不是用户的选择，必须保守，宁留不删。
  ;         两条路径都把「走的是哪条、为什么」写进 teardown 日志，便于事后分辨。
  ${If} ${Silent}
    StrCpy $7 "0"
    StrCpy $R1 "silent=/S unattended (upgrade path likely), default keep config"
  ${Else}
    StrCpy $7 "1"
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON1 \
      "卸载时本机数据怎么处理？$\r$\n$\r$\n【是 = 彻底删除，默认】$\r$\n全删 config：应用清单 apps.json、host 配置 sunshine.conf、主机配对状态 sunshine_state.json、主机身份证书、客户端私钥、运行日志。$\r$\n后果：配对关系一并断掉，重装后必须重新配对一次才能串流。$\r$\n$\r$\n【否 = 保留配置】$\r$\n保留 apps.json、sunshine.conf 与其 .bak 备份，以及配对凭据（sunshine_state.json、主机身份证书、客户端私钥）。$\r$\n好处：重装后不用重新配对，直接能连。$\r$\n（会保住应用清单、host 配置与主机身份；实测保留模式卸载→重装或覆盖安装后 uniqueid 与配对名单均不变）$\r$\n风险：本机的配对身份还留在磁盘上，别人拿到这些文件就能冒用这台机器的身份；确定机器不会落到别人手里再选这个。$\r$\n$\r$\n两种模式都会删：local-auth.token、startup_guard.json、sunshine.log.* 与缓存目录。" \
      IDNO sml_keep_config
    StrCpy $R1 "interactive=user clicked uninstall, default delete"
    Goto sml_mode_done
    sml_keep_config:
    StrCpy $7 "0"
    StrCpy $R1 "interactive=user clicked uninstall, chose keep"
    sml_mode_done:
  ${EndIf}

  ; 先跑 teardown：停/删服务、删防火墙规则；保留配置模式下它会先清掉 config 里的可再生目录。
  ; 必须在 xcopy 备份 config 之前跑，否则清完的 telemetry/covers 等会被临时副本原样拷回来。
  ${If} $7 == "1"
    nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $\"$INSTDIR\resources\host-teardown.ps1$\" -InstallDir $\"$INSTDIR$\" -ServiceName ${SML_SERVICE} -RemoveConfig -ModeReason $\"$R1$\"'
  ${Else}
    nsExec::ExecToStack '"${SML_PSEXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $\"$INSTDIR\resources\host-teardown.ps1$\" -InstallDir $\"$INSTDIR$\" -ServiceName ${SML_SERVICE} -ModeReason $\"$R1$\"'
  ${EndIf}
  Pop $9
  Pop $0

  ; 0.3-33：teardown 没跑成功就停下，不许默默删完目录就结束。
  ; 以前这里只 Pop 掉退出码，紧接着 customRemoveFiles 里 RMDir /r "$INSTDIR" 照删 ——
  ; 服务还在、防火墙规则还在、日志也没落，用户看到的却是「卸载成功」。
  ; 现在：安装目录和配置一个都不删，界面明确说「清理未完成」，并以非零退出。
  ${If} $9 != 0
    MessageBox MB_ICONSTOP|MB_OK "清理未完成（退出码 $9），这次卸载已停止。$\r$\n$\r$\n服务、防火墙规则、安装目录和配置都没有被删除 —— 机器还是卸载前的样子，可以重试或手工清理。$\r$\n$\r$\n卸载日志：%ProgramData%\SunMoonLink\logs\uninstall-*.log$\r$\n安装日志：$INSTDIR\backup\install-log.txt" /SD IDOK
    SetErrorLevel 5
    Quit
  ${EndIf}

  ; 选保留：teardown 清完后再把 config 整份搬到临时目录，等文件删完再搬回来
  ${If} $7 == "0"
    ${IfNot} ${FileExists} "$SYSDIR\xcopy.exe"
      MessageBox MB_ICONSTOP|MB_OK "找不到 xcopy：$\r$\n$SYSDIR\xcopy.exe$\r$\n$\r$\n无法先把配置备份出来，继续卸会把配置一起删掉，卸载已停止（什么都没删）。" /SD IDOK
      SetErrorLevel 5
      Quit
    ${EndIf}
    RMDir /r "$TEMP\sml-config-keep"
    nsExec::ExecToStack '"$SYSDIR\xcopy.exe" "$INSTDIR\config" "$TEMP\sml-config-keep" /E /I /H /Y /Q'
    Pop $9
    Pop $0
    ${If} $9 > 1
      ; xcopy 退出码 0=有文件复制、1=没有文件可复制、>=2 才是真错误；真错误时不能往下删目录
      MessageBox MB_ICONSTOP|MB_OK "保留配置失败（xcopy 退出码 $9），卸载已停止（什么都没删）。$\r$\n$\r$\n可以先手工备份 $INSTDIR\config 再重试。" /SD IDOK
      SetErrorLevel 5
      Quit
    ${EndIf}
  ${EndIf}
!macroend

; ---------- 删文件：删完把保留的 config 放回去 ----------
!macro customRemoveFiles
  RMDir /r "$INSTDIR"
  ${If} ${FileExists} "$TEMP\sml-config-keep\*.*"
    CreateDirectory "$INSTDIR\config"
    nsExec::ExecToStack '"$SYSDIR\xcopy.exe" "$TEMP\sml-config-keep" "$INSTDIR\config" /E /I /H /Y /Q'
    Pop $9
    Pop $0
    RMDir /r "$TEMP\sml-config-keep"
  ${EndIf}
!macroend

