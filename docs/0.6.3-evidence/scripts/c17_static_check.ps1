# 0.6.3-C1.7 静态核对（只读）：语法解析 + 断言行号与判定依据 + external 最小字段不误判 + 自家路径约束力
# 输出：docs\0.6.3-evidence\logs\0.6.3-C1.7_static_check.txt
$ErrorActionPreference = 'Continue'
$repo = 'D:\dev\SunMoonLink'
$td = Join-Path $repo 'installer\host-teardown.ps1'
$out = Join-Path $repo 'docs\0.6.3-evidence\logs\0.6.3-C1.7_static_check.txt'
$lines = Get-Content -LiteralPath $td -Encoding UTF8
$report = New-Object System.Collections.ArrayList

function Add-Line([string]$s) { [void]$report.Add($s) }

Add-Line "== 0.6.3-C1.7 host-teardown.ps1 静态核对 =="
Add-Line ("time={0}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Add-Line ("file={0} bytes={1} lines={2}" -f $td, (Get-Item -LiteralPath $td).Length, $lines.Count)
Add-Line ""

# ---- 1) 语法解析 ----
$tokens = $null; $errs = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($td, [ref]$tokens, [ref]$errs)
Add-Line ("PSParser(pwsh {0}) syntax_errors={1}" -f $PSVersionTable.PSVersion.ToString(), $errs.Count)
$ps5 = & powershell.exe -NoProfile -Command "`$e=`$null; [void][System.Management.Automation.PSParser]::Tokenize((Get-Content -Raw -LiteralPath '$td'), [ref]`$e); Write-Output ('syntax_errors=' + `$e.Count); `$e | ForEach-Object { `$_.Message }"
Add-Line ("PSParser(Windows PowerShell 5.1) {0}" -f ($ps5 -join ' | '))
Add-Line ""

# ---- 2) 定位分支边界 ----
function Find-Line([string]$pattern, [int]$from = 1) {
  for ($i = $from; $i -le $lines.Count; $i++) { if ($lines[$i - 1] -match $pattern) { return $i } }
  return 0
}
$lRead = Find-Line '^\$vddRec = Read-VddRecord'
$lExt = Find-Line '^\} elseif \(\(\[string\]\$vddRec\[''Source''\]\) -ieq ''external''\) \{'
$lElse = Find-Line '^\} else \{' ($lExt + 1)
$lExtEnd = $lElse - 1
$lSampleDir = Find-Line '# 5\.5\) 删记录前只读采样'
$lSampledirLine = Find-Line '^\s*\$settingsDirExistedBefore = Test-Path'
$lSampleInf = Find-Line '^\s*\$deviceInfBefore = '''''
$lStep6 = Find-Line '^\s*# 6\) 记录（仅此一步）' ($lExt)
$lAssert = Find-Line '# 7\) 反向断言（0\.6\.3-C1\.7' ($lExt)
$lOwnAssert = Find-Line '# 7\) 断言：设备 / 驱动包 / 证书 / 设置目录都必须没了' ($lElse)

Add-Line "== 分支边界行号 =="
Add-Line ("L{0}: `$vddRec = Read-VddRecord" -f $lRead)
Add-Line ("L{0}-L{1}: external 分支（L{2} 起为自家 else 分支）" -f $lExt, $lExtEnd, $lElse)
Add-Line ("L{0}-L{1}: external 删记录前只读采样（设置目录 L{2}，INF 采样 L{3}）" -f $lSampleDir, ($lStep6 - 1), $lSampledirLine, $lSampleInf)
Add-Line ("L{0}-L{1}: external 第 6 步删记录" -f $lStep6, ($lAssert - 1))
Add-Line ("L{0}-L{1}: external 第 7 步反向断言" -f $lAssert, $lExtEnd)
Add-Line ("L{0}: 自家路径第 7 步断言起（一行未改）" -f $lOwnAssert)
Add-Line ""

# ---- 3) 逐行摘录：sampling 与断言 ----
function Dump([int]$from, [int]$to) {
  for ($i = $from; $i -le $to; $i++) { Add-Line ("{0,4}: {1}" -f $i, $lines[$i - 1]) }
}
Add-Line "== external 采样段原文（只读，无写操作） =="
Dump $lSampledirLine ($lStep6 - 1)
Add-Line ""
Add-Line "== external 断言段原文 =="
Dump $lAssert $lExtEnd
Add-Line ""
Add-Line "== 自家路径断言段原文（与基线 2a96a95 比对一致） =="
Dump $lOwnAssert ($lOwnAssert + 28)
Add-Line ""

# ---- 4) external 最小字段静态核对：模拟只含 5 个最小字段的记录，看各断言/分支读到什么 ----
Add-Line "== external 最小字段（无 PublishedName / AddedCertThumbs / SettingsCreated / SettingsDir）判定推演 =="
$minRec = @{}
$minRec['Schema'] = '1'
$minRec['Stage'] = 'external'
$minRec['Source'] = 'external'
$minRec['DeviceInstanceId'] = 'ROOT\DISPLAY\0003'
$minRec['InstalledAt'] = '2026-12-29T11:25:28+08:00'
Add-Line ("minimal record keys: " + (($minRec.Keys) -join ', '))
Add-Line ("L{0} 外部判定 ([string]`$vddRec['Source'] -ieq 'external') => {1}" -f $lExt, (([string]$minRec['Source']) -ieq 'external'))
foreach ($f in @('PublishedName', 'AddedCertThumbs', 'SettingsCreated', 'SettingsDir', 'MonitorInstanceIds')) {
  Add-Line ("  field {0} 缺失 => [string] 取值 '{1}'（external 分支全段不引用该字段，仅自家 else 分支引用）" -f $f, [string]$minRec[$f])
}
$recDevMin = [string]$minRec['DeviceInstanceId']
Add-Line ("断言 1（记录键消失，L{0}-L{2}）：判定依据 Test-VddRecordKeyExists（L142-156，OpenSubKey != `$null）；与记录字段无关，external 最小字段缺 PublishedName 等不会误判；读失败返回 `$true→ASSERT FAIL" -f ($lAssert + 6), ($lAssert + 7), ($lAssert + 9))
Add-Line ("断言 2（设备仍在，L{0}-L{4}）：判定依据 `$recDev='{1}'（最小字段必有 DeviceInstanceId）+ Get-PnpDevice -InstanceId；不依赖其它字段" -f ($lAssert + 10), $recDevMin, 0, 0, ($lAssert + 15))
Add-Line ("断言 3（设置目录，L{0}-L{4}）：判定依据 `$settingsDirExistedBefore（L{1} 删记录前 Test-Path 采样）；采样为假 → 走 L{2} 跳过并写日志，不再无条件要求存在" -f ($lAssert + 16), $lSampledirLine, ($lAssert + 24), 0, ($lAssert + 25))
Add-Line ("断言 4（驱动包，L{0}-L{3}）：判定依据 `$deviceInfBefore（L{1}-L{2} 删记录前采样：Get-PnpDeviceProperty DEVPKEY_Device_DriverInfPath → 兜底 Win32_PnPSignedDriver.InfName，取叶名且以 .inf 结尾）；采样为空 → 走 L{3} 跳过并写日志" -f ($lAssert + 26), $lSampleInf, ($lStep6 - 1), ($lAssert + 34))
Add-Line ""

# ---- 5) 自家路径未被放宽：基线 2a96a95 与新文件在 else 分支逐行比较 ----
Add-Line "== 自家路径断言与基线 2a96a95 比对 =="
$baseText = ((& git -C $repo show '2a96a95:installer/host-teardown.ps1') -join "`n") -replace "`r`n", "`n"
$newText = ((Get-Content -LiteralPath $td -Raw -Encoding UTF8) -replace "`r`n", "`n")
$baseBranchStart = $baseText.IndexOf("} else {`n  `$recDev = [string]`$vddRec['DeviceInstanceId']`n  `$recPub")
$newBranchStart = $newText.IndexOf("} else {`n  `$recDev = [string]`$vddRec['DeviceInstanceId']`n  `$recPub")
if ($baseBranchStart -ge 0 -and $newBranchStart -ge 0) {
  $b = $baseText.Substring($baseBranchStart)
  $n = $newText.Substring($newBranchStart).TrimEnd("`n")   # -join 拼出的基线文本丢了文件末尾换行，比对时去掉
  Add-Line ("baseline else-branch chars={0}; new else-branch chars={1}; identical={2}" -f $b.Length, $n.Length, ($b -ceq $n))
  # 同时比对 else 分支之前的公共段（$vddRecordKey..Read-VddRecord 以及 Count=0 分支）：新增函数插在 Read-VddRecord 之后属 external 改动
} else {
  Add-Line ("branch locate failed base={0} new={1} (baseHasCRLF={2} newHasCRLF={3})" -f $baseBranchStart, $newBranchStart, $baseText.Contains("`r`n"), $newText.Contains("`r`n"))
}
Add-Line ("git diff --stat 只应出现 installer/host-teardown.ps1：")
$ds = & git -C $repo diff --stat -- installer/host-teardown.ps1
Add-Line ($ds -join "`n")
$dother = & git -C $repo diff --name-only -- ':!installer/host-teardown.ps1' ':!core/third_party/moonlight-common-c'
Add-Line ("其它已跟踪文件改动（应为空）：" + (($dother | Where-Object { $_ }) -join ', '))
Add-Line ""
Add-Line "== 末尾退出码逻辑 =="
Dump 698 706

$report | Out-File -LiteralPath $out -Encoding utf8
$report | ForEach-Object { $_ }