# 0.11-C 卡4/8：多设备并行 + 删掉标签「已连接／未连接」

- 仓：`D:\dev\SunMoonLink`，main 分支，前置 HEAD=`cb9015b`（0.11-B 卡3）。
- 真机：N 机 FROSTIX 作控制端（本机，electron 开发态 + CDP 9333），A 机（192.168.31.178）与 TC572（10.126.126.21）作被控端。
- 提交前缀：`0.11-C`。`core/build/` 本地构建产物（smcore.exe）不入提交，只提交源码。

## 改了哪些文件（只在客户端仓）

| 文件 | 改什么 |
|---|---|
| `app/index.html` | 删 `tabStatus()`（已连接/未连接/连接中/应用中三档）→ 新 `tabWarn(tabId)`：只在**真出问题**时给弱提示（`重连中` / `连不上` / `掉线`），灰色小点+灰色小字（无底色、无边框、不用绿色/琥珀色），恢复即消失；`renderTabs` 只在 `tw` 非空时渲染 `.twarn`；`.tst` 三档 CSS 换成 `.twarn`。重连成功事件里：隐藏态会话补一次 `sessSendRectNow(0×0)` + `sessEnqueueBitrate(s,'rehide')`；`sessEnqueueBitrate` 把 `rehide` 与新隐藏同口径（不覆盖 `s.lastVisibleBps`）。`onStatus` 在 linkFail/ready/掉线/终态几处补 `renderTabs()`（弱提示真出真消），并加 `s.everReady` 供「掉线」判定；`connected=false` 分支隐藏标签也记 linkFail（按会话）。 |
| `main/index.js` | ① `render:session-bitrate` 新增 `action=rehide`：与 hide 同路径压 2000，`prev` 取新会话挂载码率 `sess.opts.bitrate`，日志 `SESSHIDE key=.. action=rehide bps=2000 prev=.. hidden=1 why=reconnect clientname=.. api=ok`；② 删掉全局 `lastMountOpts` 兜底（`reconnectSession` / `onGracefulTermination` 只认这一路自己的 `sess.opts` / `lastOptsByKey.get(key)`，没有就报错，不拿别的会话参数去挂；`vdd:status` 兜底改 `payload.host` / 环境变量）；③ 全局 `selfCoreDownAt` 改成按会话 key 的 `selfCoreDownAtByKey` Map（`markSelfCoreDown(why,key)`）。 |
| `core/src/sml_input.h` / `sml_input.cpp` / `smcore_main.cpp` | **快捷键会话归属**：原来每个 core 进程都装系统级键盘钩子 / 轮询 `Ctrl+Alt+Shift+Q`（停流）与 `Ctrl+Alt+Enter`（释放鼠标），不区分哪一路是当前可见会话——两路并行时按一次停流键两路一起退。新增 `InputPump::OverlayVisible()`（overlay 可见 = 这一路是当前可见标签、没被 0×0 隐藏、宿主没最小化），钩子、Tick 释放热键、主流停热键三处都只归可见会话。已用 MSBuild 重编 `core/build/Release/smcore.exe`（本地产物，不入库）。 |

## 必做项落点

1. **多设备并行（会话层）**：会话表 `VIDEO.sessions` / 主进程 `sessions` / `reconnectJobs` / `lastOptsByKey` / `bw` 选档历史（`host|分辨率@帧率`）/ 状态栏读数（`paintStats` 取 `curTab()` 的会话 `s.frames/stat1s/status`，`onStatus` 按 `st.key` 回填）/ 菜单闸（`activeMenuSession()` + 主进程按 `sess` 回发）本来就按会话 key（带宿主前缀）或按设备分开；本卡补掉的两处跨会话共享：全局 `lastMountOpts`（删）、全局 `selfCoreDownAt`（按 key）；以及 core 侧系统级停流/释放热键不按可见会话隔离（改为 `OverlayVisible()` 才响应）。
2. **卡 3 遗留 1（隐藏态自动重连后压回 2000）**：见下「卡 3 遗留」。
3. **删标签标记**：标签 DOM 不再输出「已连接」「未连接」「连接中」「应用中」任何字样或绿色/底色块；开着的标签就是连着。
4. **弱提示**：仅 `重连中` / `连不上` / `掉线` 三种，灰色小点+灰色小字（`.twarn`），不是状态灯；没有把「已连接」换说法复活。
5. **弱提示按会话**：`tabWarn(tabId)` 只看这一路自己的 `reconnecting/linkFail/s.everReady+s.status.ready`；杀 A 路时只有 A 标签出现「重连中」，I 标签无变化。

---

## 验收 1~7 读数与证据（真机，2026-12-31 晚 / 2027-01-01 凌晨）

> 日志均为 `core/build/t07-render.log` 的原文切片，存 `logs/*.txt`；截图存 `screens/`。

### 验收 1：两台同时连（会话层）
- 两个标签：`主页面 | A | I · \\.\DISPLAY2`，`2 个会话`；截图 `screens/01_two_tabs.png`（复现留档 `screens/01b_two_tabs_both_ready.png`）。
- 两个独立 smcore、同时 `ready=true`：A（tab1）PID **25596**，TC572（tab2）PID **31084**；日志原文 `logs/01_connect_both.txt`：
  - `mount(tab1) hwnd=0xD1170 slot={"x":0,"y":134,"w":1200,"h":672} pid=25596`
  - `mount(tab2) hwnd=0xD1170 slot={"x":0,"y":134,"w":1200,"h":672} pid=31084`
  - 切到 tab2 后 tab1 按会话隐藏：`SESSHIDE key=tab1 action=hide bps=2000 prev=10000 hidden=1 clientname="A" api=ok`（tab1 会话仍 ready=true、PID 25596 不变）。
- 复现留档 `logs/01_state_both_ready.json`：两路 `ready=true`，PID 12636（A，隐藏）/25984（TC572，可见）。
- 两路同时出画面的截图属卡6，本卡不作门禁。

### 验收 2：一路 kill smcore（杀的是隐藏态的 A 路 PID 25596）+ 卡 3 遗留 1
- 另一路不动：TC572 PID **31084 前后不变**；槽位/PID/码率无变化（日志全程无 tab2 的 QUALITY/SESSHIDE）。
- 掉的那一路标签出现弱提示：`tabsDom = {"id":"1","text":"A · 仅观看 重连中","warn":"重连中"}`，`reconnecting=[1]`；截图 `screens/02_weak_hint_on_tab1.png`。
- 自动重连成功、提示消失、PID 更新：`PIDS_AFTER = [{31084,10.126.126.21},{12636,192.168.31.178}]`；截图 `screens/02_weak_hint_gone_tab1.png`（`warn=""`）。日志 `logs/02_kill_hidden_reconnect.txt`：
  - `exited(tab1) code=1 signal=null`
  - `auto-reconnect(tab1) 启动 reason=peer-lost`
  - `reconnect(tab1) manual=false release(192.168.31.178)=true settle=SUNSHINE_SERVER_FREE slot={"x":0,"y":134,"w":1200,"h":672}`
  - `mount(tab1) ... pid=12636`
  - `auto-reconnect(tab1) 成功 attempt=1`
  - **rehide 原文**：`2026-12-31T18:07:19.867Z [render] SESSHIDE key=tab1 action=rehide bps=2000 prev=10000 hidden=1 why=reconnect clientname="A" api=ok`
  - 对应压档：`QUALITY apply key=tab1 type=bps old=10000 new=2000 source=sesshide ... old_pid=12636 session_kept=1 ... note=会话内即时生效，未重连`

### 验收 3：一路关标签
- 两路在线时关掉活动标签 tab2（TC572，PID 31084）：`logs/03_close_tab2.txt` → `stop(tab2) (unmount) stopReason=user pid=31084`、`exited(tab2) code=0`；tab1（A，PID **12636**）不断流、`ready=true`，弱提示不出现（`reconnecting=[] linkFail=[] warn=""`）。截图 `screens/03_after_close_tab2.png`。
- 点回剩余标签 tab1：`SESSHIDE key=tab1 action=show bps=10000 prev=2000 hidden=0 api=ok`，PID 仍 12636（`logs/03b_click_tab1_resume.txt`）。

### 验收 4：双路各自隐藏/恢复（4 行 SESSHIDE + 4 行 QUALITY）
`logs/04_hide_show_switch.txt`（切 tab1 → 切 tab2 往返一次，PID 始终 25596 / 31084、`session_kept=1`）：

```
QUALITY apply key=tab2 type=bps old=10000 new=2000 source=sesshide ... old_pid=31084 ...
SESSHIDE key=tab2 action=hide bps=2000 prev=10000 hidden=1 clientname="Frostix" api=ok
QUALITY apply key=tab1 type=bps old=2000 new=10000 source=sesshide ... old_pid=25596 ...
SESSHIDE key=tab1 action=show bps=10000 prev=2000 hidden=0 api=ok
QUALITY apply key=tab1 type=bps old=10000 new=2000 source=sesshide ... old_pid=25596 ...
SESSHIDE key=tab1 action=hide bps=2000 prev=10000 hidden=1 clientname="A" api=ok
QUALITY apply key=tab2 type=bps old=2000 new=10000 source=sesshide ... old_pid=31084 ...
SESSHIDE key=tab2 action=show bps=10000 prev=2000 hidden=0 api=ok
```

### 验收 5：标签字样消失
- grep 结果：`logs/05_grep_tab_label.txt`（`app/index.html` 全部「已连接|未连接」命中）——只剩注释行（93/2094/3810/5253/5591）、占位画面角标 `.mocktag`「未连接 · 示意画面」（1293，按卡不改）和设备列表的「从未连接」（1841/1843）；**标签渲染路径（`renderTabs`/`tabWarn`）输出 0 处**。
- `logs/05b_grep_render_path.txt`：`function renderTabs|function tabWarn|tabStatus|\.tst` 只剩两个函数定义行，`tabStatus`、`.tst` 已不存在。
- 截图对比：改动前 `screens/00_before_card3_switch_tab1_old_labels.png`（卡3 `06_switch_01_tab1.png`：两个标签右侧都有绿色「已连接」徽标）→ 改动后 `screens/01_two_tabs.png`（两个标签只有名字，无任何状态字样/绿标）。

### 验收 6：弱提示真出真消（同一标签 tab1 对齐）
- 有弱提示：`screens/02_weak_hint_on_tab1.png`（tab1 右侧灰色小点+「重连中」；tab2 无提示）。
- 无弱提示：`screens/02_weak_hint_gone_tab1.png`（重连成功后同一标签提示消失）。

### 验收 7：自动档双路各自 AUTOPICK，key 分离
`logs/01_connect_both.txt`：
- `AUTOPICK key=192.168.31.178|2560x1440@180 hist=3046,2169,1573 recvEsKbps=2169 askedTier=10000 damage=0.000 chosen=10000 reason=healthy_keep=10000`
- `AUTOPICK key=10.126.126.21|1920x1080@100 hist=402,401,401 recvEsKbps=401 askedTier=10000 damage=0.001 chosen=10000 reason=healthy_keep=10000`
`logs/02_kill_hidden_reconnect.txt`（A 路掉线存历史 + 重连各自选档，key 仍是 A 自己的）：
- `AUTOPICK history-saved key=192.168.31.178|2560x1440@180 asked=10000 recvEsKbps=995 reqCapKbps=6988 damage=0.000 lost=0 n=3`
- `AUTOPICK key=192.168.31.178|2560x1440@180 hist=2169,1573,995 recvEsKbps=1573 askedTier=10000 damage=0.000 chosen=10000 reason=healthy_keep=10000`

### 追加取证：停流热键的会话归属（必做 1「快捷键…会话归属」）
两路在线、I（tab3，可见）为活动标签、A（tab1，隐藏）在后台时，注入真实 `Ctrl+Alt+Shift+Q`：
- 结果：只有可见的 tab3（TC572，PID 29672）收到 `user-stopfkey` 退出；隐藏的 tab1（A，PID 12636）活着、`ready=true`、无退出/无重连。
- `logs/08_hotkey_stop.txt`：
  - `stop(tab3) (user-stopfkey) stopReason=user pid=29672`
  - `user-stop(tab3) EVT user-stop 收到：按用户主动停流处理（stopReason=user，不自动重连）`
  - `exited(tab3) code=0 signal=null`
- 截图 `screens/08_after_hotkey_only_tab1.png`（只剩 tab1，A 一路仍在线）。

---

## 卡 3 遗留
- **遗留 1（隐藏态自动重连没压回 2000）→ 本卡已收**：`app/index.html` 重连成功事件里对 `s.hidden && s.mounted` 的会话补发 0×0 矩形 + `sessEnqueueBitrate(s,'rehide')`；主进程 `render:session-bitrate` 认 `rehide`，日志 `SESSHIDE key=tab1 action=rehide bps=2000 prev=10000 hidden=1 why=reconnect clientname="A" api=ok`（见验收 2）。`lastVisibleBps` 保持 10000，切回可见时照旧 `show bps=10000 prev=2000`。
- **遗留 2（真断网）、遗留 3（固定档真机覆盖）** → 按规划方处理记入最终验收卡 8 的欠账清单，本卡不硬凑。

## 未做项 / 观察项（均未改，留规划方裁决）
1. **切标签会把控制权 release 成「仅观看」，且切回来不会自动 claim**（`app/index.html` `act==='tab'` 只 `releaseControl(prevTab)`）：两标签来回切一次，两个标签都会变成「仅观看」（`onlyView=true`），需手动开菜单「观看模式」才能拿回控制。这是 2026-12-11（`8b68eb4`）就有的单边逻辑，本卡多标签后第一次暴露；涉及「用户主动选仅观看」与「切走自动释放」混用同一个布尔，属于控制权口径问题，本卡没动，留给规划方决定是否单开卡。
2. **关掉活动标签后停在设备页**（`closeTabById` 里 `S.remote=false`），剩余标签的会话仍在线（`ready=true`，隐藏在 2000），点一下剩余标签即回画面并 `show` 回原码率（验收 3 已验）。是否要「关掉活动标签自动切到剩余标签」属体验口径（卡 5/6/7 范围），未改。
3. **音频只出一路**：主进程挂载时若已有别的会话在跑，这一路带 `--no-audio`（既有口径）。两路并存时第二路无声；且被杀的那一路自动重连回来时因为另一路还在，也会带 `--no-audio`（之后两路都没有音频）。卡 4 没提音频，未改，留规划方决定多设备并行下音频怎么算。
4. 两路同时出画面（两个宿主窗口）→ 卡 6；真断网、固定档真机覆盖 → 卡 8 欠账。

## 复现脚本（`scripts/`）
- `ev.js` / `lib3.js` / `shot.ps1`：CDP 连接、eval、截屏（沿用卡3）。
- `tmp/connectA.js`、`tmp/connectI.js`、`tmp/connectI3.js`、`tmp/state.js`：连接 A / TC572 与状态快照。
- `t4_switch.js`（验收 4）、`t2_kill_hidden.js`（验收 2/6 + 遗留 1）、`t3_close_tab.js` / `t3b_click_tab1.js`（验收 3）、`t1_second_both.js`（验收 1 复现留档）、`send_key_a3.ps1`（真实热键注入，取自 0.6.3 证据脚本）。
