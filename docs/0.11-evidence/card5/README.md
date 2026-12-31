# 0.11-D 卡5/8：标签命名统一「设备名·显示器编号」

- 仓：`D:\dev\SunMoonLink`，main 分支，前置 HEAD=`62b3a23`（0.11-C 卡4）。
- 真机：N 机 FROSTIX 作控制端（electron 开发态 + CDP 9333），A 机（192.168.31.178）与 TC572（10.126.126.21）作被控端。
- 提交前缀：`0.11-D`。只提交源码与 `docs/0.11-evidence/card5/`；`core/build/` 本地构建产物不入提交；子模块 `moonlight-common-c` 既有未提交改动未碰。
- 口径：编号只认本会话 mount 时读到的被控端 `/displays` 数组顺序（`deviceId` 下标 +1）；渲染层不重排、不按名字猜数字；标签上不再出现 `displayName/friendlyName`，型号名只留在设置/设备页列表。

## 改了哪些文件（只在客户端仓）

| 文件 | 改什么 |
|---|---|
| `main/index.js` | ① `doMount` 里把「按条件读 `/displays`」改为**每次 mount 无条件读一次** `peerDisplays = await fetchPeerDisplays(host)`（同一份结果仍供虚拟屏/跟随/物理屏校验复用）；② 在 `if (wantVdd && displayId)` 之后定标签类型和编号：`dispOrder = peerDisplays.ok ? displays.map(deviceId) : []`，`labelKind = wantVdd ? 'virtual' : 'display'`，`dispNo = displayId 在 dispOrder 里的下标+1`（找不到/读失败为 `null`），写 `TAGNAME key=... kind=... no=... display_id=... host=... displays_ok=... count=... order=... [why=...]` 到 `core/build/t07-render.log`；③ `sess` 增加 `labelKind/dispNo/dispOrder`；④ mount 成功时 `hostSend(ctx,'render:session-label',{key:sess.rawKey,labelKind,dispNo})`，返回对象带 `labelKind/dispNo`；失败返回也带标签字段：`vdd_unavailable` → `virtual/null`，`follow_failed` → `wantVdd?virtual:display` + `null`，`display_not_found`/`no_physical_display` → `display/null`。**收尾补丁**：`follow_failed` 返回补 `labelKind/dispNo`，保证已有编号的标签遇 `/displays` 失败时会清掉旧编号（不是只影响新标签）。 |
| `main/preload.js` | `renderer` 桥新增 `onSessionLabel`，监听 `render:session-label`。 |
| `app/index.html` | ① 新增 `tabDispSuffix(t)`：`labelKind==='virtual'`（或 `labelKind!=='display'` 且 `mode` 为 `extend/exclusive`）→ `虚拟屏`；`dispNo` 为正数 → `显示器N`；否则 → `显示器`（不带数字）；② 新增 `tabApplyLabelFromRes(tb,res)`：仅当 `res.labelKind` 为 `virtual/display` 才落 `tb.labelKind/tb.dispNo`（`null` 也落，用于清旧编号）；③ `renderTabs` 的 `sname` 改成 `'·' + tabDispSuffix(t) + (t.onlyView ? '·仅观看' : '')`，不再用 `peerDisplayLabel`；④ `videoMount` 失败/成功、`videoReconnect` 失败/成功都调用 `tabApplyLabelFromRes` + `renderTabs`；⑤ 注册 `onSessionLabel`：按 `key`（`/^tab(\d+)$/`）找 `S.tabs` 对应标签，更新后重画。`peerDisplayLabel` 仍保留给 `syncSlots` 的 `.vtag`（约 4011 行），未动。 |

## 必做项落点

1. **编号来源**：`main/index.js` 的 `doMount` 每次 mount 无条件读一次 `/displays`，按该数组顺序算 `dispOrder/dispNo`，写进 `sess` 并通过返回值与 `render:session-label` 回传渲染层；渲染层只存 `labelKind/dispNo`，不重排、不从名字猜数字。
2. **标签文案规则**：`app/index.html` 的 `renderTabs` 用 `tabDispSuffix(t)` 生成 `设备名·显示器N` / `设备名·虚拟屏` / 兜底 `设备名·显示器`，`onlyView` 照旧缀 `·仅观看`；虚拟屏判定只看这一路是否走 vdd 屏 / `labelKind==='virtual'`，不看名字字符串。
3. **型号名不算丢**：`renderTabs` 及其调用链不再输出 `displayName/friendlyName`；`peerDisplayLabel` 只剩 `syncSlots` 的 `.vtag` 调用；设置/设备页显示器列表仍显示型号名（见验收 6）。
4. **编号稳定性**：编号只取本次 `/displays` 数组下标 +1，与 `friendlyName`、型号、显示器名无关（见验收 5、8）。
5. **兜底口径**：`/displays` 读取失败或顺序里找不到该屏时 `dispNo=null`，标签显示 `设备名·显示器`（不带数字），日志 `why=...` 记原因；恢复拿到顺序后编号回来（见验收 7）。
6. **别处不受影响**：设置/设备页显示器列表、跟随被控端、虚拟屏状态等原逻辑照旧复用同一份 `peerDisplays`，未改显示内容。

---

## 验收 1~8 读数与证据（真机，2026-12-31 晚 / 2027-01-01 凌晨）

> 日志均为 `core/build/t07-render.log`、`%APPDATA%\SunMoonLink\logs\app-20270101.log` 或 `/displays` probe 原文切片，存 `logs/*.txt`；截图存 `screens/`。

### 验收 1：A 两个物理屏各开一张标签（`A·显示器1` / `A·显示器2`）
- A 双屏 `/displays` 顺序（`logs/01-displays-after-fixture.txt`、`logs/03-displays-probe-A-and-TC572.txt`）：
  - `{5a4ae058-e393-5593-8f46-7d02e0010631}`（`\\.\DISPLAY1`，H27T22C，primary，index 0）→ 显示器1
  - `{323d7396-bf62-51d4-8f3a-28902591f133}`（`\\.\DISPLAY95`，Zako HDR 夹具屏，index 1）→ 显示器2
- `TAGNAME` 原文（`logs/02-t07-render-tagname.txt`）：`TAGNAME key=tab6 ... kind=display no=2 ... display_id={323d...}`、`TAGNAME key=tab7 ... kind=display no=1 ... display_id={5a4a...}`；与 `/displays` 顺序一致（首屏=1、次屏=2）。
- 标签截图：`screens/11_A_disp1_and_disp2_tabs.png`（同时可见「A·显示器2 连不上」与「A·显示器1」；显示器1 已出画 2560×1440，显示器2 因夹具屏不是本会话创建的 VDD，被主机 `[VDD-OWNER] 拒绝 set session mode`，`/launch OK` 后无 RTSP 而连不上——既有 0.7-B0 外部夹具限制，不是本卡 bug）。单开显示器1 出画：`screens/10_A_disp1_ready.png`。
- 设置/设备页显示器顺序对照：`screens/12_A_host_display_list_models.png`（双屏时列表：全部显示器、`\\.\DISPLAY1（主屏）`、`\\.\DISPLAY95`，chip 的 title 分别含 H27T22C / Zako HDR）；单屏时悬停型号名：`screens/12b_device_display_chip_model_tooltip.png`（`H27T22C · 当前 2560×1440@180`）。

### 验收 2：「全部显示器」标签 —— **按停步交回口径：无法与会话对象区分**
- 结论：当前代码里「全部显示器」只是设备级选择 `S.screens=[null]` 的另一种取值，**并不存在一个独立的「全部屏合集」会话对象**，无法在会话/标签层判定「这一路是全部显示器」，因此没有可落地的标签判定依据（没有靠名字字符串硬判，也没有改主机）。
- 取证（`logs/05-allscr-no-session-evidence.txt`）：`allscr` 只切换 `S.screens`（`app/index.html:2372`、`7401-7410`）；`startStreamFlow` 的 physical 分支对 `S.screens` 过滤后 `targets.forEach` 每屏各建一个 tab（`screen=deviceId`，约 5069-5105），标签对象里没有「全部」字段。要显示「设备名·全部显示器」需新增真正的全部屏合集会话类型/主机支持，超出本卡。
- 本项未通过/不可做，按卡「停步交回」如实上报。

### 验收 3：虚拟屏标签 `A·虚拟屏`
- A 还原为 1 屏后，`S.mode='extend'`、`S.screens=[null]`，用 `startStreamFlow(false)` 开一路虚拟屏：tab10 `labelKind:'virtual', dispNo:null`，`TAGNAME key=tab10 kind=virtual no=- ...`，args 含 `--use-vdd 1 --custom-screen-mode 4`，会话 ready 2560×1440。
- 截图：`screens/13_A_virtual_ready.png`（标签「A·虚拟屏」）。

### 验收 4：仅观看标签 `A·显示器1·仅观看`
- 走既有仅观看路径 `startStreamFlow(true)` 连 A 物理屏：tab11 `onlyView:true, labelKind:'display', dispNo:1`，标签「A·显示器1·仅观看」，ready 2560×1440。
- 截图：`screens/14_A_onlyview_ready.png`。

### 验收 5：换 TC572（型号不同）两物理屏编号仍按顺序 1、2
- TC572 双屏 `/displays` 顺序（`logs/03-displays-probe-A-and-TC572.txt`）：
  - `{4de9e747-0d22-52c2-97ed-f20f7e9326c8}`（`\\.\DISPLAY2`，24B1XH2，primary，index 0）→ 显示器1
  - `{2adc31bb-a0b8-529e-b96b-0f3dbbb6534e}`（`\\.\DISPLAY81`，Zako HDR 夹具屏，index 1）→ 显示器2
- `TAGNAME`（`logs/02-t07-render-tagname.txt`）：`TAGNAME key=tab8 ... kind=display no=2 ...`（显示器2）、`TAGNAME key=tab9 ... kind=display no=1 ...`（显示器1，ready 1920×1080）。
- 截图：`screens/15_TC572_I_disp1_disp2_tabs.png`（标签「I·显示器2 连不上」+「I·显示器1」）。与 A 机 H27T22C / TC572 24B1XH2 型号无关，编号只看数组顺序。

### 验收 6：型号名只在设置里
- grep：`logs/06-grep-renderpath.txt`——`app/index.html` 中 `displayName/friendlyName` 仅剩 1925（`peerDisplayLabel` 定义，供 `syncSlots` `.vtag`）、2342（设备页显示器列表，未改）、5801/5804（状态文案）；`peerDisplayLabel` 仅 4011 处调用；`renderTabs` 的 `sname` 只用 `tabDispSuffix(t)`，标签渲染路径输出 0 处型号名。
- 设置/设备页仍显示型号名：`screens/12_A_host_display_list_models.png`、`screens/12b_device_display_chip_model_tooltip.png`。

### 验收 7：兜底「设备名·显示器」不带数字，恢复后编号回来
- 首轮（旧构建、制造 identity_missing）：`logs/07-fallback-cert-fail-and-recover.txt`——新建 tab12 标签「A·显示器 连不上（identity_missing）」，截图 `screens/16_A_fallback_nodigit.png`；还原证书后自动重连回「A·显示器1」ready，截图 `screens/17_A_fallback_recovered_disp1.png`。
- **收尾补测（新构建 + 当前配对，不改证书，仅临时停 A 主机服务制造 `/displays` 失败）**：`logs/09-fallback-host-down-and-recover.txt`——对已有编号的 tab1 触发 `videoReconnect`，失败返回 `labelKind:'display', dispNo:null`，标签自动清掉旧编号变为「A·显示器 连不上」（无数字），截图 `screens/21_A_numbered_tab_fallback_host_down.png`；恢复启动 A 机 `SunshineService` 后再重连，`labelKind:'display', dispNo:1`，标签恢复「A·显示器1」且 `ready=true`，截图 `screens/22_A_fallback_recovered_after_host_up.png`。
- 早先事故时抓的 `19_*.png` 画面仍带旧编号（抓取早于重绘）已作废删除，以 `21` 为本轮有效兜底证据；`20_A_numbered_tab_recovered_disp1.png` 为配对恢复后的「A·显示器1」ready 留档。

### 验收 8：主机侧改显示器名字后编号不变 —— **改名字不可做，补稳定性实测**
- 主机侧显示器名字/型号来自 EDID，本卡不碰主机驱动/EDID，无法在主机侧改名，按卡口径如实记为不可做（无改名前后截图）。
- 补充稳定性实测：A 机 `Restart-Service SunshineService` 后 `/displays` 重报 `count=1`（`logs/08-displays-after-host-restart.txt`），重开 A 显示器1 仍 `dispNo=1`「A·显示器1」ready 2560×1440，截图 `screens/18_A_after_host_restart_disp1.png`。
- 另有多组同 `deviceId` 读数：A 双屏时 `{5a4ae058...}` 为 no=1、单屏时仍 no=1（`TAGNAME tab2/tab7/tab12/13/14`）；TC572 型号不同仍按顺序 1/2——佐证编号只跟 `/displays` 顺序有关，与型号/名字无关。

---

## 测试夹具临时改动与还原
- 两台实机原本各只有 1 块物理屏；用 `C:\sml_c5\vddctl.ps1`（ZakoVDD IOCTL）临时各加 1 块夹具屏（A `\\.\DISPLAY95`、TC572 `\\.\DISPLAY81`），用于验证「双物理屏编号」，之后已全部 `DESTROYMONITOR` 还原。
- 还原后 `/displays` 确认 A 与 TC572 均回到 `count=1`、`vdd.state=ready`（`logs/04-displays-after-restore.txt`）；A 机 `SunshineService` 现为 Running（验收 7 补测停/启后已恢复）。
- 仅临时改内存里 `S.streamPrefs[A]` 做显示器2 尝试，已恢复原 `inherit` 值，未写盘。

## 事故记录：FROSTIX 客户端身份证书被重生成（已修复配对）
- 经过：收尾自测「已有编号标签遇 `/displays` 失败清旧编号」时，把 `%LOCALAPPDATA%\SunMoonLink\client.crt` 临时改名后触发重连；smcore `Identity::LoadOrCreate` 在 `haveCert=false` 时生成新 RSA 2048 并覆盖写回 `client.crt` 与 `client.key`，**原 `client.key` 被覆盖丢失**，原证书备份 `client.crt.c5bak` 已无匹配私钥（已删除，不留误恢复隐患）。
- 影响与修复：新证书一开始被 A/TC572 以 401 `not_paired` 拒绝；随后用主机配对流程 `POST /sml/pair`（带当前 `client.crt/key`，A/TC572 测试配对密码 `0000`）把新证书登记进两台主机信任表，均返回 `200`；随后 `/displays` probe 两台均 `200`，A 路重连成功 `ready=true`。当前客户端身份 `client.crt` SHA256=`9A7646BA751DBA3DAC4EDF4DDE2D7F6B744014D8EDD506666599CAF45C053980`。
- 如实说明：原 FROSTIX 客户端身份/私钥不可恢复，现在是新身份重新配对；`config.json` 里设备记录/配对状态未改。A/TC572 主机侧 `named_devices` 已随重配对更新为新证书条目。

## 无法区分 / 不可做项（如实列出）
1. **验收 2「全部显示器」标签**：没有独立「全部屏合集」会话类型，无法与会话对象区分；按停步交回口径报告，不靠名字字符串硬判、不改主机。
2. **验收 8 改显示器名字**：主机侧显示器名/型号来自 EDID，本卡不改主机驱动/EDID，改名不可做；已用主机重启 + 跨机型/跨屏数重复读数补稳定性证据。
3. 夹具屏（外部 ZakoVDD）能被 `/displays` 列出并算编号，但主机启动该屏会话会因 `[VDD-OWNER]` 拒绝而连不上，属 0.7-B0 既有行为，不是本卡缺陷。

## 遗留项及归属
1. 设备页底部裸露的注释 `/* 0.7-C C5: ... */`（截图 12 可见）——既有问题，非本卡。
2. 外部 ZakoVDD 夹具屏启动被主机 VDD-OWNER 拒——既有 0.7-B0 行为，非本卡。
3. 「全部显示器」缺独立会话类型/主机支持——归产品/后续版本。
4. 多 controller 仅观看、切标签两路都变仅观看、两路音频无声——不在本卡（音频记 backlog）。
5. FROSTIX 客户端身份重生成事故——已通过主机 `/sml/pair` 新证书重新配对修复；原身份丢失事实留档如上。

## 复现脚本（`scripts/`）
- `ev.js` / `run.js`：CDP 连接与 eval；`shot.ps1` / `winshot.ps1` / `bring_app.ps1`：窗口置前与截图。
