# v0.12 卡 5/7 · 出包 0.12.0-beta.1 + 主机 exe 硬门禁 证据（README 写结论）

日期：2027-01-01　仓库：`D:\dev\SunMoonLink`（老包，main，基线 b422050）　主机仓 `D:\dev_fork\Sunshine-Foundation`（HEAD dd72860）未动
完整哈希清单见同目录 `哈希清单.md`；原始输出在本地 `logs/`（不入库）。

---

## 结论摘要

| 目标 | 结论 |
|---|---|
| 出包 | `npm run dist`（0.11-J 同一套命令）exit=0，产出 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe`：**223,191,272 B / SHA256 `B278DE5ECE77AAE10A6EB0A12A6740521B3A203B50D30F4ACBCBE119F8038D4A`**，VersionInfo FileVersion **0.12.0.1** / ProductVersion **0.12.0-beta.1**；build 过程自带 `host:verify --check-packaged` 通过 |
| 主机 exe 换 dd72860 构建 | 覆盖前 `host\sunshine.exe` = 311,682,432 B / `B444F26C…3F7A61E4`（已另存 `dist\_baseline\sunshine-0.11-host.exe` 供卡 6 兜底）；覆盖后 = **311,932,678 B / `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`**，与 `D:\dev_fork\Sunshine-Foundation\build\sunshine.exe` 同值；`host-manifest.json` 新增条目 `release-0.4-53` 并设为 active |
| 硬门禁 a（包内 sunshine.exe） | 7za 解包安装包 → `sunshine.exe`（包根）**311,932,678 B / `6BE62EB9…3F98FD12`**；实装到 `C:\Program Files\SunMoonLink\sunshine.exe` 同值 |
| 硬门禁 b（唯一性） | 包内（含 tools、assets、resources、resources\core、resources\vdd）文件名恰为 `sunshine.exe` 命中数 = **1**（详见 §2.2 罗列） |
| 硬门禁 c（无老哈希） | 解包树 194 个文件逐个 SHA256，等于 `B444F26C…3F7A61E4` 的 **0 个** |
| 冒烟 4 条 | a 日志首行 `version=0.12.0-beta.1 packaged=true` ✔　b 界面「关于」页 `v0.12.0-beta.1` ✔　c 客户区 1200×800 / 界面 40+40+45=**125** ✔　d 卸载 exit=0，SUMMARY kept `apps.json｜sunshine.conf｜sunshine_state.json｜credentials`，哈希逐一不变 ✔ |

提交：
- `0.12-5` 本卡单独一笔：`package.json`、`tools/host-manifest.json`、`installer/host-setup.ps1`（只改版本串） + 本目录 `README.md`/`哈希清单.md`/`screens/`/`scripts/`（不含 `logs/`、不含 `host\sunshine.exe`、不含 `dist\`）

---

## 1. 出包

命令（仓库根）：`npm run dist`，输出落 `dist\0.12.0-beta.1-build.log`（副本在 `logs/0.12.0-beta.1-build.log`）。脚本链 `apply-vendor-patches.js && verify-host.js && electron-builder --dir && verify-host.js --check-packaged && electron-builder --win nsis && verify-host.js --check-packaged …` 全部 OK（日志里 `[vendor-check]`/`[template-check]`/`[web-check]`/`[vdd-check]`/`[host-check]` 各节点均 OK，`electron-builder 26.18.0` `--dir` 与 `--win nsis` 两段都走完，末尾 `building block map`），最后一行 `=== exit=0 2027-01-01T17:28:30.2769998+08:00 ===`（17:27:45 开始，全程 45 秒）。

产物：

| 文件 | 字节数 | SHA256 |
|---|---|---|
| `SunMoonLink-Setup-0.12.0-beta.1.exe` | 223,191,272 | `B278DE5ECE77AAE10A6EB0A12A6740521B3A203B50D30F4ACBCBE119F8038D4A` |
| `SunMoonLink-Setup-0.12.0-beta.1.exe.blockmap` | 234,706 | — |

`npm run host:verify:packaged`（出包后，读 `dist\win-unpacked`）原始输出（`logs/host_verify_packaged.txt`）：

```
> sunmoonlink@0.12.0-beta.1 host:verify:packaged
> node tools/verify-host.js --check-packaged

[template-check] OK config-template 已纳入版本库且无未提交改动（跟踪 2 个文件：apps.json、sunshine.conf）
[vendor-check] OK 2 张 vendor 补丁已应用，子模块在上游基准上
[web-check] OK 0.3-11 C1: no web UI directory in the package payload
[vdd-check] OK source 随包 ZakoVDD 校验通过：win11=100.0.18.2(8 files) win10=15.0.15.10(5 files) + MIT LICENSE；共 15 项 bytes+sha256 一致，无 MttVDD/VddAssistant
[vdd-check] OK packaged 随包 ZakoVDD 校验通过：win11=100.0.18.2(8 files) win10=15.0.15.10(5 files) + MIT LICENSE；共 15 项 bytes+sha256 一致，无 MttVDD/VddAssistant
[host-check] OK packaged host 二进制与清单 active=release-0.4-53（0.4-53 0.12-1 GET /display-modes 全量显示模式枚举 + 会话帧率四条规则①②③④）一致 size=311,932,678 sha256=6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12
[template-check] OK 包里模板与仓库逐字节一致 apps.json=25DDCD448BDE66669145BD77B3D40B91D6C9A8839D377132DE56FBEF272A2627 sunshine.conf=03D7733D8AA3C193BFBC097D2ECEBACCC3DF025ECF830F2B2B3823813F169675
```

`npm run host:verify`（换完 exe、改完 manifest、打包前，`logs/host_verify.txt`）：

```
[template-check] OK config-template 已纳入版本库且无未提交改动（跟踪 2 个文件：apps.json、sunshine.conf）
[vendor-check] OK 2 张 vendor 补丁已应用，子模块在上游基准上
[web-check] OK 0.3-11 C1: no web UI directory in the package payload
[vdd-check] OK source 随包 ZakoVDD 校验通过：win11=100.0.18.2(8 files) win10=15.0.15.10(5 files) + MIT LICENSE；共 15 项 bytes+sha256 一致，无 MttVDD/VddAssistant
[host-check] OK host 校验通过 size=311,932,678 bytes sha256=6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12 entry=release-0.4-53（0.4-53 0.12-1 GET /display-modes 全量显示模式枚举 + 会话帧率四条规则①②③④，peercheck=有）
```

`tools/verify-host.js` 判据未动（`git diff` 里没有它）。

---

## 2. 硬门禁（真读包，不沿用 win-unpacked 推断）

解包方式：electron-builder 缓存里的 `7za.exe x dist\SunMoonLink-Setup-0.12.0-beta.1.exe -odist\_gate5\setup_extract`（7za 直接列出安装器的全部 194 个内嵌文件，解包 exit=0）。扫描脚本 `scripts/package_gate.ps1`、`scripts/asar_scan.js`，原始输出 `logs/gate5_package_scan.txt`、`logs/gate5_asar_scan.txt`。

### 2.1 包内 sunshine.exe 的路径 / 字节数 / SHA256

- 路径（包内相对路径）：`sunshine.exe`（包根，装完即 `C:\Program Files\SunMoonLink\sunshine.exe`）
- 字节数：**311,932,678**
- SHA256：**`6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`**
- 与 `D:\dev_fork\Sunshine-Foundation\build\sunshine.exe`（dd72860 构建）同 size 同 SHA256；与 `host\sunshine.exe`、`dist\win-unpacked\sunshine.exe`、实装后的 `C:\Program Files\SunMoonLink\sunshine.exe` 全部同值
- 旁证（二进制字符串扫描）：新 exe 含 `/display-modes`、`display-modes`、`[FPS-RULE]`、`rule=3_above_display_max` 四个串；`dist\_baseline\sunshine-0.11-host.exe` 四个都不含

### 2.2 「包内只有这一个 sunshine.exe」的 find 式罗列结果

```
[a] find 式：包内文件名恰为 sunshine.exe（不区分大小写）的全部命中（递归全目录：根、tools、assets、resources、resources\core、resources\vdd ...）
count=1
sunshine.exe | bytes=311932678 | sha256=6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12 | equals_new=True | equals_old=False

[b] find 式：包内 *sunshine*.exe（含服务外壳）
count=2
sunshine.exe | bytes=311932678 | sha256=6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12
tools\sunshinesvc.exe | bytes=3819069 | sha256=3E3F6C4BE17E3E53256D78B0F907657E8F075487A036B60446AD098DB6B76FED
（注：tools\sunshinesvc.exe 是服务外壳 sunshinesvc，不是 sunshine.exe）

[c] find 式：包内全部 .exe（全量罗列）
exe_total=7
resources\core\smcore.exe | bytes=1378304
resources\elevate.exe | bytes=107520
resources\vdd\tools\nefconw.exe | bytes=1013624
resources\vdd\win11\vulkan_hdr_probe.exe | bytes=334848
SunMoonLink.exe | bytes=250531328
sunshine.exe | bytes=311932678
tools\sunshinesvc.exe | bytes=3819069
```

`resources\app.asar` 另查（`scripts/asar_scan.js`）：31 个条目里含 `sunshine` 的条目 = **0**（只有 `app/`、`main/`、`build/icon.ico`、`package.json`），里面没有 exe。`assets` 目录在包内不存在（`[web-check]`/安装日志 `assert 0.3-11 C1 ok: no assets\web in the package`）。

### 2.3 「包内无 0.11 老 exe 哈希」的搜索结果

```
[d] 全包逐文件 SHA256：是否残留 0.11 老 exe 哈希 B444F26CD67E9B5DBEEDBBEBF238154C13FC305B1DE6AB7447BEE0453F7A61E4
files_hashed=194
old_hash_hits=0
new_hash_hits=1
sunshine.exe
```

### 2.4 包内其它版本相关读数

- `resources\host-setup.ps1`：`InstalledBy = 'SunMoonLink installer 0.12.0-beta.1 (0.12)'`
- `resources\app.asar` 的 `package.json`：`version = 0.12.0-beta.1`
- `resources\app.asar` 静态复核卡 3 成果（全 true）：`main/index.js` `UI_BASE_W = 1200`、`UI_BASE_H = 800`；`app/index.html` `.tabs` 高 40px、`.rtop` 高 45px

---

## 3. 冒烟（FROSTIX 实装；覆盖机器上原有 0.8.0-beta.1）

安装：`SunMoonLink-Setup-0.12.0-beta.1.exe /S`，exit=0（安装器自身 17:29:21→17:30:03 约 42 秒；装完自动拉起客户端，日志/读数都取自这次安装后的运行）。实装：`SunMoonLink.exe` FileVersion 0.12.0.1 / ProductVersion 0.12.0.0；`sunshine.exe` 311,932,678 B / `6BE62EB9…3F98FD12`；卸载登记 `SunMoonLink 0.12.0-beta.1`；服务 `SunshineService` Running；安装日志 `InstalledBy=SunMoonLink installer 0.12.0-beta.1 (0.12)`、`config preserved (existing, not seeded)`。

### 3.1 a · 日志首行

`%APPDATA%\SunMoonLink\logs\app-20270101.log` L4096（安装后第一次启动的第一行；上一行 L4095 是安装前 0.11 开发态运行的尾行）：

```
L4096: [2027-01-01T09:30:04.168Z] [INFO] 应用启动 version=0.12.0-beta.1 packaged=true electron=45.5.0 userData=C:\Users\26736\AppData\Roaming\SunMoonLink logDir=C:\Users\26736\AppData\Roaming\SunMoonLink\logs
```

（带 `--remote-debugging-port=9333` 的第二启 L4112 同值；摘录 `logs/smoke5_app_log_excerpt.txt`）

### 3.2 b · 界面上的版本号

打包版（`C:\Program Files\SunMoonLink\resources\app.asar\app\index.html`）以 `--remote-debugging-port=9333` 启动，脚本 `scripts/smoke_card5.js` 读数（`logs/smoke5_cdp.json`）：

- 渲染层 `APP_VERSION`（preload 给界面的 `app.getVersion()`）：`0.12.0-beta.1`
- 切到 设置 → 关于，页面「当前版本」整行文字：`当前版本 就是安装包里的实际版本；这一版没有更新机制 v0.12.0-beta.1`，`.ival` = `v0.12.0-beta.1`
- 截图：`screens/02_smoke_about_version.png`

### 3.3 c · 主窗客户区 1200×800、界面 125

| 读数 | 值 | 来源 |
|---|---|---|
| Win32 客户区 | **1200×800**（外框 1216×808，dpi=96 即 100%，未最大化） | `scripts/win_rect.ps1` 同款 P/Invoke `GetClientRect/GetWindowRect/GetDpiForWindow`，见 `logs/smoke5_win32_rect.txt` |
| 渲染层视口 | `innerWidth=1200, innerHeight=800, dpr=1`（屏幕 2560×1440） | `smoke_card5.js` → `logs/smoke5_cdp.json` |
| 标题栏 `.tbar` | 高 **40**（top 0） | 同上 |
| 标签栏 `.tabs` | 高 **40**（top 40） | 同上 |
| 工具条 `.rtop` | 高 **45**（computed 45px） | 同上（不串流时父级 `#remote` 隐藏，测量期间临时把其 `style.display='block'`、量完立即恢复为空串 `""`，不改产品代码/状态） |
| 合计 | 40 + 40 + 45 = **125** | 同上 `sum_h=125` |
| 主进程日志 | `ui-scale 100% host=main reason=slider display=3560857889 content=1200x800 zoom=1`（L4103）与 `reason=startup … content=1200x800 zoom=1`（L4109） | `logs/smoke5_app_log_excerpt.txt` |

截图：`screens/01_smoke_device_1200x800.png`（打包版设备页，1200×800）。

### 3.4 d · 卸载（默认保留 config 与配对数据）

- 关闭客户端（`CloseMainWindow` 正常退出）后执行 `"C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe" /S`，**exit=0**（16.8 秒）。
- 卸载日志 `%ProgramData%\SunMoonLink\logs\uninstall-20270101-173703.log`（副本 `logs/uninstall-20270101-173703.log`）关键行：
  - `SUMMARY deleted: local-auth.token | startup_guard.json | telemetry\ | covers\ | crashes\ | logs_archive\ | sparxie\ | components\`
  - `SUMMARY kept: apps.json | sunshine.conf | sunshine_state.json | credentials`
  - `SUMMARY why: 选了保留配置，保留 apps.json / … / sunshine.conf / sunshine_state.json（配对状态）/ credentials（主机身份证书）；客户端私钥同留，重装免重新配对；只清运行产物…`
  - `kept client identity files (reinstall needs no re-pair): client.crt, client.key, client.uid`
  - `uninstall done (all assertions ok)`（全部 ASSERT ok：local-auth.token / startup_guard.json / sparxie / components 已清，`%APPDATA%\SunMoonLink` 无零字节文件）
  - 注：`/S` 静默卸载走的是「默认保留配置」分支（交互卸载才默认彻底删除）——本卡没改卸载逻辑、没加任何删配置参数。
- 卸载前后哈希逐一对比（`logs/smoke6_before_uninstall.txt` vs `logs/smoke6_after_uninstall.txt`）：

| 文件 | 卸载前 / 卸载后 SHA256 | 结论 |
|---|---|---|
| `config\apps.json` | `0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315` 同值 | 保留 |
| `config\sunshine.conf` | `6BD1D1FCD5D28A258D1976355F1963DB07FD43F237CC47766BD40C78B5091B7E` 同值 | 保留 |
| `config\sunshine_state.json` | `1CB9E980E145833ECF574F9206865A0A2E1D5256573A86FCD56AFCC70B423B08` 同值 | 保留（配对状态） |
| `config\credentials\cacert.pem` | `B0B27FE3DED41E57173DCDDC6BAD8BF8B8C1996000C93DABB20161EAD585B0B6` 同值 | 保留 |
| `config\credentials\cakey.pem` | `FB19818C10D80D2E95F0F3EBB84B1F70AD0A6F862F9F62D02BA2C96AE6DFBE82` 同值 | 保留 |
| `%APPDATA%\SunMoonLink\config.json` | 卸载后仍在（3992 B，mtime 17:36:47 = 客户端正常关窗时自己保存，早于 17:37:03 卸载开始；devices 里已配对的 `I 10.126.126.21`、`A 192.168.31.178` 都在） | 保留 |

- 卸载后现场：`C:\Program Files\SunMoonLink\` 只剩 `config\`（无 `SunMoonLink.exe`/`sunshine.exe`/`Uninstall*.exe`）；无 `SunMoonLink/Sunshine/sunshinesvc/sunshine` 进程；无 `SunshineService` 服务；`HKLM\...\Uninstall` 无 SunMoonLink 记录。
- 本机现状：FROSTIX 已无安装版 SunMoonLink（只剩 `C:\Program Files\SunMoonLink\config\` 与 `%APPDATA%\SunMoonLink\config.json` 等保留数据，符合默认卸载口径）。

---

## 4. 本卡源码改动（只 3 处，均非功能代码）

1. `package.json`：第 4 行 `"version": "0.11.0-beta.1"` → `"0.12.0-beta.1"`；第 36 行 `"buildVersion": "0.11.0.1"` → `"0.12.0.1"`。其它字段未动。
2. `tools/host-manifest.json`：新增条目 `release-0.4-53`（file `sunshine.exe`、relPath `host/sunshine.exe`、bytes 311932678、sha256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`、source.commit `dd7286028d2a0bc1597d23473824b825cfb8ddcf`、productVersion `0.4-53`、peercheck=有），`active` → `release-0.4-53`，`activeWhy`/`updatedAt` 同步；旧条目（含 `release-0.4-52`）原样保留。
3. `installer/host-setup.ps1` 第 981 行：`InstalledBy = 'SunMoonLink installer 0.11.0-beta.1 (0.11)'` → `'SunMoonLink installer 0.12.0-beta.1 (0.12)'`。
   - 说明：这是写进 VDD 安装记录（`HKLM\SOFTWARE\SunMoonLink\VDD`）的安装器版本标识，0.10→0.11 也只在同一行改过版本串；只动字符串，脚本逻辑/分支/断言未动，`installer.nsh` 未动。

`git diff --stat`（本卡提交前）：`installer/host-setup.ps1 | 2 +-`、`package.json | 4 ++--`、`tools/host-manifest.json | 28 +++++++++++++++++++++++++---`（另 `core/third_party/moonlight-common-c | 0` 是既存脏子模块，未提交未还原）；另新增 `docs/0.12-evidence/card5/`。功能代码（`main/`、`app/`、`core/`）零改动。

`host\sunshine.exe` 属 `.gitignore` 的二进制区，未入 git；`dist\` 全部未入 git（含 `dist\_baseline\sunshine-0.11-host.exe`、`dist\_gate5\` 解包现场）。

---

## 5. 发现一处缺陷（本卡不许改，只记录回交）

设备页「显示方式」卡片底部（`screens/01_smoke_device_1200x800.png` 可见）直接露出了一段 JS 注释原文：

```
/* 0.7-C C5：旧 /sml/vdd/* 的 vdd_needs_manual 横幅与「清除标记并重试」已移除（旧路由在主机 0.7-B0 退场，官方 display_device 路径下不存在手动恢复标记）。 */
```

来源：`app/index.html` 2542–2543 行的 `/* … */` 注释写在模板字符串里面，被当正文渲染出来。是 0.7-C（f386438）就有、本卡之前版本同样有的界面文案泄漏，与 0.12 改动无关；本卡按规矩未修，留待后续决定。

---

## 6. 边界确认

- 功能代码未改（`main/`、`app/` 零 diff）；主机仓 `D:\dev_fork\Sunshine-Foundation`（dd72860）未动、未构建；`core` 子模块既存脏（`core/third_party/moonlight-common-c`）原样未提交未还原；`tools/verify-host.js` 判据未动；`installer/installer.nsh` 未动。
- 未打 tag、未建 Release、未上传任何东西。
- 本目录 `logs/` 不入库（保持未跟踪），与 card2/3/4 一致。

## 7. 本目录文件

- `README.md`（本文）
- `哈希清单.md`
- `screens/`：`01_smoke_device_1200x800.png`、`02_smoke_about_version.png`
- `scripts/`：`package_gate.ps1`、`asar_scan.js`、`smoke_card5.js`、`win_rect.ps1`
- `logs/`（本地保留，不提交）：`0.12.0-beta.1-build.log`、`gate5_package_scan.txt`、`gate5_asar_scan.txt`、`host_verify.txt`、`host_verify_packaged.txt`、`smoke0_before_install.txt`、`smoke1_after_install.txt`、`smoke5_app_log_excerpt.txt`、`smoke5_cdp.json`、`smoke5_win32_rect.txt`、`smoke5_device.png`、`smoke5_about_version.png`、`smoke6_before_uninstall.txt`、`smoke6_after_uninstall.txt`、`uninstall-20270101-173703.log`
