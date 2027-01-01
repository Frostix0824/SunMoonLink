# 0.12 卡7：修 F3（会话内分辨率/帧率下发无效）+ 重出包 0.12.0-beta.1

- 仓库：`D:\dev\SunMoonLink`，起点 HEAD `3a05dee`（0.12-5）；主机仓 `D:\dev_fork\Sunshine-Foundation` 封于 `dd72860`，未动。
- 本卡提交：`0.12-6: 修会话内改分辨率/帧率不生效（F3）`（源码 + 本目录 README/screens/scripts，不含 logs）；`0.12-7: 重出包 0.12.0-beta.1（F3 修复后重打）`（本条线的打包/冒烟证据更新，见文末）。
- 结论：**F3 是既有缺陷、本版修**（不是 0.12-2 / f75656d 引入）。断点在「置顶画质菜单窗 → 主窗」这条回传链：**界面写了新值、也派发了 change，但回传落到主窗隐藏副本节点时该节点已游离，合成 change 冒泡不到 document，偏好没写、主进程也没收到**。

## 一、F3 根因（一句话）

置顶菜单窗（`index.html?menu=1`）里画质三项（`select[data-qpref]`）改值后，是借主窗一份隐藏副本的 `data-mid` 把「合成 change」送回主窗节点的；一旦主窗 `render()→renderMenu()` 换过 `#rmenu` 子节点（旧节点游离，菜单窗 rAF 才重推新面板），菜单窗这一侧仍拿着旧 `data-mid`：主窗 `menuWin.onControl` 按旧 mid 取到**游离旧节点**，`el.value=新值; dispatchEvent(change)` 在游离节点上冒泡不到 `document`，`document` 上的 `select[data-qpref]` 委托不触发 → `setStreamPref` 没被调用 → 设备偏好仍是「沿用设置/继承」→ 主进程无 QUALITY 记录 → 会话不重连；而菜单窗原生下拉已经显示成 1920×1080。**断点：写了没发到主窗生效链（发了，但落在游离节点上等于没发）。**

> 备注：改前在「菜单窗面板已是新版、mid 在表且节点在线」的正常时序下改值是能生效的（今天实测 CDP 改值 / 真实鼠标点选均可出 QUALITY via=remount）；卡6 记的无效落在上面这个重排窗口 / 旧 mid 上。改后用与改前完全相同的确定性竞态脚本（`scripts\f3_repro.js` / `scripts\f3_after.js`）复现与验收。

## 二、改前复现三环节读数（旧包 dist\win-unpacked 内 app.asar，确认无 applyQPrefChange）

脚本 `scripts\f3_repro.js`，原始输出 `logs\before_fix_probe.json.txt`，同段主进程日志切片 `logs\before_fix_applog_slice.txt`。

| 环节 | 读数 |
|---|---|
| a 渲染层菜单窗选项值 | 竞态前：mid `m1_bztc9` value=`inherit`，27 项；主窗重排后 `mapHasMid=false`、`stampedNodesConnected=[false]`；在菜单窗选 1920×1080：before `inherit` → after `1920x1080`，`optionPresent=true`，27 项 |
| b 主进程/偏好 | `S.streamPrefs.res` 仍 `resMode=inherit,res=null`；`prefOf().res={mode:'inherit'}`；`resolvedQuality().resText='跟随被控端'`；主窗 `#rmenu` 选中项 `inherit`；`midCount=7` 未变 |
| c 设备页/设置页读回偏好 | 仍是「沿用设置（跟随被控端）」——设备页 select 绑的就是 `prefOf()`，即 inherit |
| 主进程日志 | 该时段只有脚本开头主动复位触发的 `QUALITY apply key=tab2 type=res old=1920×1080 new=跟随被控端 source=device ... via=remount`（mount 参数 `--width 2560 --height 1440 --fps 30`），**没有任何 res→1920×1080 的 QUALITY 行** |
| 事后 | 菜单窗重绘回 `mid m1_wi0xj value=inherit`（用户视角：刚才明明选了 1920×1080，会话没变，再打开菜单又变回去了） |

## 三、引入点判定：既有缺陷、本版修

依据全文 `logs\inducement_evidence.txt`（git 只读查询）：

- `git show --stat f75656d`（0.12-2 卡2）改的是 `app/index.html`（+340 一带）、`main/index.js`、`main/preload.js` 与 card2 证据；`app/index.html` 的 hunk 落点只在 `RMENUS.quality` 的 res 选项/resCtx（~L3400-3413）、`prefOf`/`resModesOf`/`videoRequestOptions`（~L4415 起）、`setStreamPref` 内 res 值规范化（~L4843）、`videoRequestOptions`（~L4949）；**没有一处碰** `stampMenuInteractive`、`menuWin.onControl`、`initMenuWin` 的 change 监听、`sendControl`。
- `git log --reverse -S 'stampMenuInteractive' -- app/index.html` → `319eb97 0.2-18 第五轮：串流顶部菜单改独立置顶小窗`；`-S "select[data-qpref]"` → `319eb97` 起、`4b78232 0.7-E: 画质三项真生效…` 接入。即这条 mid 回传链自 0.2-18/0.7-E 就是现在这个样子，0.11 一直如此。
- 结论：不是 f75656d 引入，属于**既有缺陷、本版修**（提交信息照卡面写，无「修 0.12-2 回归」字样）。

## 四、修复内容（`app/index.html` 单文件，+30/−14，4 处）

| # | 位置 | 改动 |
|---|---|---|
| ① | `stampMenuInteractive`（~L1463） | 选择器去掉 `select[data-qpref]`：画质三项不再进 `menuMidMap` 隐藏副本通道 |
| ② | 主窗 `menuWin.onControl`（~L1617） | 新增 `p.type==='qpref'` 分支：`if(p.key&&p.dev) applyQPrefChange(String(p.dev), String(p.key), p.value, null); return;`；其余 `mid`（`select[data-opt]`/`input[data-rk]`）仍走原样 |
| ③ | 菜单窗 `initMenuWin` 的 host `change` 监听（~L1730） | `select[data-qpref]` 改发语义身份 `mw.sendControl({type:'qpref', key:s.dataset.qpref, dev:s.dataset.dev, value:s.value})`，不再拼 mid；`select[data-opt]` 仍发 mid |
| ④ | `setStreamPref` 前新增 `applyQPrefChange(devId,qkey,v,sourceEl)`（~L4849） | 画质三项改值唯一入口：自定义码率时 `sourceEl` 回退 `deviceBpsSelectValue(devId)`+`openBpsCustom({scope:'device',id:devId,source:'overlay'})`，其余 `setStreamPref(devId,qkey,v,'overlay')`；主窗 `document` 的 `select[data-qpref]` 委托分支改调它 |

为什么只动这里：改后同一路径只剩一条生效链——置顶菜单窗里改 `select[data-qpref]` → `qpref` 语义回传 → `applyQPrefChange` → `setStreamPref` →（偏好变了即）`applyQualityIfActive` → `via=remount` 重挂会话（码率若是可调档走 `via=bitrate_api` 热改）；无置顶菜单窗时页内 select 的 `change` 直接走同一个 `applyQPrefChange`。旧的 mid→游离节点→合成 change 的开口已删（stamp 不再收 qpref；菜单窗不再为 qpref 发 mid），没有留第二套。`main\index.js` / `main\preload.js` 未改（`menu:control` 本来就透传任意 payload）。

## 五、改后复测（dev 源码运行 `electron .`，与改前同一份竞态脚本 `scripts\f3_after.js`）

原始输出 `logs\after_fix_probe.json.txt`；主进程日志摘录 `logs\after_fix_quality_log.txt`；core 会话日志 `logs\after_fix_negotiated.txt`；状态/配置快照 `logs\after_fix_state.json.txt`、`logs\after_fix_config.json.txt`；主机侧读数 `logs\after_fix_host_readings.txt`；截图 `screens\01_after_fix_session_1920x1080_30fps.jpg`。

### 5.1 分辨率 1920×1080（同一竞态：主窗刚重排、菜单窗尚未换新面板时在菜单窗改值）

| 环节 | 读数 |
|---|---|
| a 渲染层 | `resRace.stampedNodesConnected=[]`（qpref 已不在 mid 表）；`resChange` before `inherit` → after `1920x1080`，`optionPresent=true`，27 项 |
| b 偏好/主进程 | 0.8s 后 `pref.resMode=own,res=1920x1080`，`prefView.res={mode:'own',val:'1920x1080'}`，`resolved.resText='1920×1080'`；主进程日志 `QUALITY apply key=tab1 type=res old=跟随被控端 new=1920×1080 source=overlay priority=res:device,fps:settings:60 帧,bps:settings:自动 via=remount start old_pid=21252 reason=画质改动触发重连` |
| c 设备页读回 | `prefOf(dev).res = {mode:'own',val:'1920x1080'}`（设备页下拉即 1920×1080） |
| 会话实际读数 | `render:mount 拉起 key=tab1 pid=32372 args=--host 192.168.31.178 … --width 1920 --height 1080 --fps 60 --display-id {5a4ae058-…}`；`QUALITY … result=ok old_pid=21252 new_pid=32372 elapsed_ms=1918`；`resSettled: ready=true w=1920 h=1080 fps=60`（随后帧率测试把 core 日志截断重写，终态协商行见 5.2） |

### 5.2 帧率 30 帧

| 环节 | 读数 |
|---|---|
| a 渲染层 | `fpsChange` before `inherit` → after `30 帧`，`optionPresent=true`，11 项 |
| b 偏好/主进程 | `fpsMid: pref.fpsMode=own,fps='30 帧'`，`resolved.fpsText='30 帧'`；日志 `QUALITY apply key=tab1 type=fps old=60 帧 new=30 帧 source=overlay priority=res:device,fps:device,bps:settings:自动 via=remount start old_pid=32372 reason=画质改动触发重连` → `render:mount 拉起 key=tab1 pid=19952 args=… --width 1920 --height 1080 --fps 30 --display-id {5a4ae058-…}` → `result=ok old_pid=32372 new_pid=19952 elapsed_ms=3191` |
| c 设备页读回 | `prefOf(dev).fps = {mode:'own',val:'30 帧'}` |
| 会话实际读数 | `fpsSettled: ready=true w=1920 h=1080 fps=30`；core 最终 `协商结果: 1920x1080 30fps HEVC 请求 10000 kbps（主机侧视频上限 6988 kbps）` |

（附加回归）码率在菜单窗改 5 Mbps（新通道同一入口）：`QUALITY apply key=tab1 type=bps old=自动 new=5 Mbps source=overlay … via=bitrate_api result=ok kbps=5000 http=200 root.bitrate=1 old_pid=19952 session_kept`，偏好 `bpsMode=own,bps='5 Mbps'`；改后配置见 `logs\after_fix_config.json.txt`（测试末尾状态：res own 1920x1080 / fps own 30 帧 / bps own 5 Mbps）。

### 5.3 被控端显示模式读数（如实说明）

- 会话中 `GET /displays`（mTLS 直连 A:47984）返回 `{"count":0,"displays":[]}`——这是卡6 已记录的 **F2**（捕获占用时 DXGI duplication 自检失败），本卡明令不许顺手修，故「会话内读被控端 current_mode」这一路在 0.12 拿不到。
- 会话中 `GET /display-modes?device_id={5a4ae058…}` 返回 200/count=151；H27T22C 物理屏没有 1920×1080@30 模式（有 1920×1080@60）→ 30 帧是主机侧 [FPS-RULE] 按会话限帧，不改物理屏刷新率。
- 会话结束后 `GET /displays` 回到 `current_mode 2560×1440@180`（主机已还原）。
- N 机对 A 机 47990 端口 http/https 均连接拒绝、`\\192.168.31.178\C$` 不可访问，A 主机侧 [FPS-RULE]/sunshine 日志本次取不到；因此本卡用**客户端侧三条实测**作为会话实际读数：主进程 mount 参数（`--width 1920 --height 1080 --fps 30`）+ core 协商结果（`1920x1080 30fps`）+ 渲染层会话状态（`w=1920 h=1080 fps=30 ready=true`）。其余主机侧读数见 `logs\after_fix_host_readings.txt`。

## 六、打包与硬门禁（同版本号原地重出）

### 6.1 旧包作废 + 重新生成
- 旧包 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe`（223,191,272 B / `B278DE5E…8D4A`）先改名为 `dist\SunMoonLink-Setup-0.12.0-beta.1.obsolete.exe`（其 `.blockmap` 同步改名 `.obsolete.exe.blockmap`）；旧构建日志改名 `0.12.0-beta.1-build.card5-old.log`。
- `npm run dist`（`apply-vendor-patches && verify-host && electron-builder --dir && verify-host --check-packaged && electron-builder --win nsis && verify-host --check-packaged`）exit=0（`dist\0.12.0-beta.1-build.log` 副本 `logs\0.12.0-beta.1-build.log`，末尾 `=== exit=0 2027-01-01T19:18:34… ===`；`[vendor-check]/[web-check]/[vdd-check] source+packaged/[host-check] packaged/[template-check]` 全 OK）。
- `package.json` 未改：version `0.12.0-beta.1`、build.buildVersion `0.12.0.1`；`tools/host-manifest.json`、`installer/host-setup.ps1` 未改（主机 exe 同 dd72860 构建，模板校验逐字节一致）。

### 6.2 新包清单（哈希清单）
| 项 | 值 |
|---|---|
| 新包 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe` | **223,191,684 B** / SHA256 `E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622`（mtime 2027-01-01 19:18:28，与旧包不同，确认重打） |
| VersionInfo | FileVersion `0.12.0.1` / ProductVersion `0.12.0-beta.1` |
| 包内解包（7za，194 文件）`resources\app.asar` | 1,315,869 B / `1AB62E062FFD9ABE704A441A3BEE757690B4C4D524FDC16A5209624C727D9E5E`；asar 内 `app/index.html` 含 `applyQPrefChange`、`type==='qpref'` 分支，旧选择器（stamp 仍收 qpref）不存在（`logs\gate_unpacked_asar_fix_check.txt`）；`version=0.12.0-beta.1`；`.tabs 40px`/`.rtop 45px`/`UI_BASE_W=1200`/`UI_BASE_H=800` 全 true（`logs\gate_asar_scan.txt`） |
| 实装 `C:\Program Files\SunMoonLink\SunMoonLink.exe` | 250,531,328 B，FileVersion 0.12.0.1 / ProductVersion 0.12.0-beta.1；实装 asar 同样含修复（`logs\gate_installed_asar_fix_check.txt`） |

### 6.3 硬门禁 a–d 逐条
| 门禁 | 结果 |
|---|---|
| a 包内 sunshine.exe | 解包 `sunshine.exe`（包根）**311,932,678 B / SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`**，equals_new=True / equals_old=False；实装 `C:\Program Files\SunMoonLink\sunshine.exe` 同字节数 |
| b 唯一性 | 包内（递归全目录）文件名恰为 `sunshine.exe` 命中数 = **1**（`tools\sunshinesvc.exe` 3819069 B 是服务外壳，非 sunshine.exe）；`*sunshine*.exe` 共 2 条 |
| c 无老哈希 | 解包树 194 个文件逐个 SHA256：等于 0.11 老 exe 哈希 `B444F26CD67E9B5DBEEDBBEBF238154C13FC305B1DE6AB7447BEE0453F7A61E4` 的 **0 个**；new_hash_hits=1（仅 sunshine.exe） |
| d `npm run host:verify:packaged` | exit=0；`[template-check]`、`[vendor-check]`、`[web-check]`、`[vdd-check] source`、`[vdd-check] packaged`、`[host-check] packaged`（active=release-0.4-53，size=311,932,678，sha256=6BE62EB9…3F98FD12）、`[template-check] packaged` 全 OK |

原始输出：`logs\gate_package_scan.txt`、`logs\gate_asar_scan.txt`、`logs\gate_host_verify_packaged.txt`。

## 七、冒烟四条（FROSTIX 实装新包）

安装：`SunMoonLink-Setup-0.12.0-beta.1.exe /S`，exit=0（三轮安装均很快；实装覆盖 0.12-5 旧包，配置保留，安装器自身卸载旧版日志 `uninstall-20270101-191925.log` 仍列 kept apps.json|sunshine.conf|sunshine_state.json|credentials）。

| 冒烟 | 读数 |
|---|---|
| a 日志首行 | `[2027-01-01T11:19:50.303Z] [INFO] 应用启动 version=0.12.0-beta.1 packaged=true electron=45.5.0 userData=…`（第二次启动 `--remote-debugging-port=9333` L 同值；`logs\smoke_app_log_excerpt.txt`） |
| b 关于页版本号 | 打包版 CDP 读数 `smoke5_cdp.json`：关于页行 `当前版本 … v0.12.0-beta.1`，`APP_VERSION=0.12.0-beta.1`；截图 `screens\03_smoke_about_version.jpg` |
| c 客户区 1200×800 + 界面 125 | Win32：windowRect 1216×808、clientRect **1200×800**、dpi=96、zoomed=False（`logs\smoke_win32_rect.txt`）；渲染层 innerW=1200 innerH=800 dpr=1（`logs\smoke5_cdp.json`）；`.tbar 40 + .tabs 40 + .rtop 45 = 125`（同文件 chrome.sum_h=125）；主进程日志 `ui-scale 100% host=main … content=1200x800 zoom=1`；截图 `screens\02_smoke_device_1200x800.jpg` |
| d 卸载默认保留配置 | 客户端正常关窗后 `"C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe" /S` exit=0（16.5s）；卸载日志 SUMMARY kept `apps.json｜sunshine.conf｜sunshine_state.json｜credentials`、kept client identity `client.crt, client.key, client.uid`、`uninstall done (all assertions ok)`；前后 SHA256 逐一比对 apps.json / sunshine.conf / sunshine_state.json / credentials\cacert.pem / cakey.pem / %APPDATA%\SunMoonLink\config.json / client.crt|key|uid 全部不变；`C:\Program Files\SunMoonLink\` 只剩 `config\`，无进程/服务残留（`logs\smoke_uninstall_compare.txt`、`logs\uninstall_before.txt`、`logs\uninstall_after.txt`、`logs\uninstall-20270101-192548.log`） |

卸载验证完后已把新包重新静默装回 FROSTIX（`/S` exit=0、23.1s，配对/配置保留免重配，`SunMoonLink.exe` 0.12.0.1 / 0.12.0-beta.1 + `sunshine.exe` 311,932,678 B + SunshineService Running），并正常关掉了客户端窗口；即 FROSTIX 现装的是修好 F3 的新包。测试期间给 A 机设备偏好留下的末态为 res `1920x1080` / fps `30 帧` / bps `5 Mbps`（见 `logs\after_fix_config.json.txt`）。

## 八、目录与脚本

- `scripts\f3lib.js` / `f3_repro.js` / `f3_after.js`：CDP 连客户端主窗/置顶菜单窗，改前复现与改后复测（同一竞态脚本）。
- `scripts\hostget.js`：带客户端 mTLS 证书直连主机 47984 的 GET 工具（读 `/displays`、`/display-modes`）。
- `scripts\package_gate.ps1` / `asar_scan.js`：沿用卡5 的解包树硬门禁扫描（sunshine.exe 计数/哈希/老哈希全包扫描/asar 字段）。
- `scripts\smoke_card7.js` / `win_rect.ps1`：沿用卡5 的冒烟读数（视口/界面 125/关于页版本）与 Win32 客户区量测。
- `scripts\ui.ps1` / `shrink.ps1` / `serve_dist.js`：沿用卡6 的真实鼠标键盘与截图/缩图/本地静态服务工具。
- `screens\01_after_fix_session_1920x1080_30fps.jpg`：改后会话中画面（tab1 1920×1080@30）。
- `screens\02_smoke_device_1200x800.jpg`、`03_smoke_about_version.jpg`：新包实装冒烟截图（设备页 1200×800；关于页 v0.12.0-beta.1）。
- `logs\`（不入 git）：改前/改后 probe 原始 JSON、主进程日志切片、协商结果、配置快照、主机侧读数、引入点依据、构建日志、门禁与冒烟原始输出、卸载日志与前后哈希。

## 九、边界确认

主机仓未动（dd72860）；core、tools/verify-host.js、协议未动；F2 与其它缺陷未修；`main\index.js`、`main\preload.js` 未改；版本号仍 `0.12.0-beta.1` / `buildVersion 0.12.0.1`（未升）；旧包 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe` 已改名 `.obsolete.exe` 作废，同版本号原地重打为新包 `E9AD2FB5…C684622`；FROSTIX 现装新包。
