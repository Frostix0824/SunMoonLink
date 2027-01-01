# 验收 5 · 停发恢复三条（异常销毁 / 切标签 / 离开串流页）＋超时兜底

- 卡面原文：a 菜单窗异常销毁：人为让菜单窗非正常关闭（例如在主进程里直接销毁该窗口而不走正常关闭回调；或让菜单渲染进程崩溃），随后键盘必须立刻恢复（恢复后按键照常到被控端）。b 切标签：开两个标签来回切一次，键盘立刻恢复。c 离开串流页：退回设备页，键盘立刻恢复。超时兜底：让菜单保持打开超过上限（上限是 MENU_GATE_MAX_MS=2000，main/index.js:2708），到点必须自动恢复（日志 MENUGATE ... on=0 reason=timeout maxMs=2000），并按键可用。四种情形各留：做法、恢复时刻读数（日志行）、恢复后按键到被控端的证据。
- 总体结论：**通过**（5a 通过 / 5b 通过 / 5c 通过 / 超时兜底通过）
- 日期：2027-01-02（UTC+8）
- 机器：FROSTIX（控制端，dev 主窗 `0x7411CC`；第二标签对端 A 机）→ TC572（被控端 Echo 回显页 `0x807AC`）；主进程 render 日志 `core\build\t07-render.log`，core 日志 `stream-ui.tab1.log`（关键快照见 `C:\sml13\ev\`，logs 不入提交）。
- 说明：5a/5b/5c 的恢复后按键验证统一用 Win 键（core `系统键捕获转发 vk=0x5B（DOWN/UP）` + TC572 前台变 `SearchApp 搜索` + 被控端截图）。5b/5c 实测日志原因观测到的是 `destroy` 而非 `tab-switch`/`page-leave`（见各条“观测口径”），功能判据“键盘立刻恢复”均在远小于 2000ms 超时内满足。

## 5a 菜单窗异常销毁

- 做法：主窗 tab1 连 TC572，TC572 Echo 前台。渲染器调用 `openStatPanel({x:80,y:150})` 打开右键设置菜单窗（menuWin）；**不调用**主窗正常 `closeMenuOverlay/closeStandaloneMenu` 收起路径，直接在菜单窗页面执行 `window.close()` 销毁该窗口（CDP 时间 `t_close=1798831219675` ↔ 本地 03:20:19.675；主进程 `menuWin` closed 处理兜底释放）。
- 恢复时刻读数：
  - `MENUGATE key=tab1 host=main on=1 maxMs=2000`（19:20:19.209）
  - `MENUOPEN ok=1 host=main type=rect win=759,445,348,492 union=80,150,346,490`（19:20:19.213）
  - `MENUGATE key=tab1 host=main on=0 reason=destroy maxMs=2000`（19:20:19.676，距 on=1 约 467ms、距销毁约 1ms，**非** 2000ms 超时）
  - core 日志：`ipc menugate -> 菜单闸=1…` → `ipc menugate -> 菜单闸=0（复位菜单闸）`；聚焦主窗后 `[422.799] I input: 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`
- 恢复后按键到被控端：按 Win → `[429.563] I input: 系统键捕获转发 vk=0x5B（DOWN）`、`[429.674] I input: 系统键捕获转发 vk=0x5B（UP）`；TC572 fg 变 `SearchApp 搜索`；截图 `screens/A5a_remote_start_after_destroy.jpg`。

## 5b 切标签（两个标签来回切一次）

- 做法：开两个标签：tab1 = FROSTIX→TC572（`dev_1798704437590_1`，在线），tab2 = FROSTIX→A 机 `192.168.31.178`（`dev_1798704562356_1`，在线；dev 客户端 `start_stream.js` 第二次点开始串流出 tab2 成功）。在 tab1 串流页打开右键设置菜单窗（menuWin）；随后 DOM 点击 tab2 切走，再点 tab1 切回。
- 恢复时刻读数：
  - `MENUGATE key=tab1 host=main on=1 maxMs=2000`（19:24:02.423）
  - `MENUGATE key=tab1 host=main on=0 reason=destroy maxMs=2000`（19:24:02.751，距 on=1 328ms，远小于 2000ms）
  - core 日志：`[634.017] 系统键捕获 放行本地（mode=2 fg=1 full=0 pause=0 watch=0 menu=1）` → `[634.343] 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`（差 326ms）
  - 切走时渲染器 `{active:2, remote:true, gate:false, kind:null}`；切回后 `{active:1, remote:true, ready:true}`。
- 观测口径：
  - 实际日志原因为 **destroy**：点击标签时渲染层既有“点面板外收起”的 click 逻辑先调用 `closeMenuOverlay()`（默认 reason=destroy）复位了菜单闸，因此 `act==='tab'` 里的 `restoreMenuInput('tab-switch')` 分支未走到（`menuInputGated` 已为 false）；但键盘恢复时刻满足“立刻”（328ms，远早于 2000ms 兜底）。
  - 跨设备切标签会触发既有 `releaseControl(prevTab)` 语义：tab1 被置 `onlyView=true`（仅观看）；切回 tab1 后用既有“观看模式”入口等价调用 `setWatch(false)` 恢复控制（`onlyView=false`，core `ipc watch -> 恢复输入`）再验证按键。
- 恢复后按键到被控端：按 Win → `[646.006] I input: 系统键捕获转发 vk=0x5B（DOWN）`、`[646.117] I input: 系统键捕获转发 vk=0x5B（UP）`；TC572 fg 变 `SearchApp 搜索`；截图 `screens/A5b_remote_start_after_tabswitch.jpg`。

## 5c 离开串流页（退回设备页）

- 做法：tab1 串流页打开右键设置菜单窗（menuWin）；180ms 内点击标签栏「主页面」`.tab.home`（等价用户点“返回主页面/设备页”），使 `S.remote=false` 退回设备页；再点 tab1 回串流页。
- 恢复时刻读数：
  - `MENUGATE key=tab1 host=main on=1 maxMs=2000`（19:24:34.218）
  - `MENUGATE key=tab1 host=main on=0 reason=destroy maxMs=2000`（19:24:34.531，距 on=1 313ms，远小于 2000ms）
  - core 日志：`[665.813] 系统键捕获 放行本地（mode=2 fg=1 full=0 pause=0 watch=0 menu=1）` → `[666.127] 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`；退回设备页后 `{active:1, remote:false, view:"host", gate:false, kind:null}`
- 观测口径：原因同样实测为 **destroy**（点击主页面时既有“点面板外收起”先复位菜单闸，`act==='home'` 里的 `page-leave` 分支未触发）；恢复时刻 313ms 满足“立刻”。
- 恢复后按键到被控端：回到 tab1 串流页（`{active:1, remote:true, onlyView:false, ready:true}`）后按 Win → `[679.826] I input: 系统键捕获转发 vk=0x5B（DOWN）`、`[679.937] I input: 系统键捕获转发 vk=0x5B（UP）`；TC572 fg 变 `SearchApp 搜索`；截图 `screens/A5c_remote_start_after_pageleave.jpg`。

## 超时兜底（MENU_GATE_MAX_MS=2000）

- 做法：不人为提前关闭菜单窗，让浮层窗/菜单窗保持打开超过 2000ms；由主进程定时器兜底释放（验收 4a/4b 同一次取证）。
- 恢复时刻读数：
  - 帧明细浮层窗（4a）：`MENUGATE key=tab1 host=main on=1 maxMs=2000`（19:17:17.108）→ `MENUGATE key=tab1 host=main on=0 reason=timeout maxMs=2000`（19:17:19.108，恰好 2000ms）；core `[228.700] 放行本地（…menu=1）` → `[230.697] 系统键捕获 生效（…menu=0）`。
  - 右键设置菜单窗（4b）：`MENUGATE … on=1 maxMs=2000`（19:18:02.390）→ `MENUGATE … on=0 reason=timeout maxMs=2000`（19:18:04.391，2001ms）；core 对应 `menu=1` → `menu=0`。
- 恢复后按键到被控端：到点后按 Win → `[261.840]/[261.951]`、`[287.944]/[288.055] 系统键捕获转发 vk=0x5B（DOWN/UP）`；TC572 fg 均为 `SearchApp 搜索`；截图 `screens/A4a_remote_start.jpg`、`screens/A4b_remote_start.jpg`。

## 证据编号

| 编号 | 内容 | 文件 |
|---|---|---|
| E5-1 | 5a 异常销毁后按 Win，被控端出开始菜单 | `screens/A5a_remote_start_after_destroy.jpg` |
| E5-2 | 5a 日志：on=1→on=0 reason=destroy（467ms）+ 转发 vk=0x5B | 本文；原始 `C:\sml13\ev\r5a_render_lines.txt`、`r5a_core.log` |
| E5-3 | 5b 切标签后恢复控制按 Win，被控端出开始菜单 | `screens/A5b_remote_start_after_tabswitch.jpg` |
| E5-4 | 5b 日志：on=1→on=0 reason=destroy（328ms）+ 转发 vk=0x5B；tab1/tab2 切换状态 | 本文；原始 `C:\sml13\ev\r5b_render_lines.txt`、`r5b_core.log` |
| E5-5 | 5c 回串流页按 Win，被控端出开始菜单 | `screens/A5c_remote_start_after_pageleave.jpg` |
| E5-6 | 5c 日志：on=1→on=0 reason=destroy（313ms）+ 转发 vk=0x5B | 本文；原始 `C:\sml13\ev\r5c_render_lines.txt`、`r5c_core.log` |
| E5-7 | 超时兜底日志：on=1→2000ms→on=0 reason=timeout maxMs=2000 + 按键可用 | 本文；card4 的 E4-3/E4-6；原始 `C:\sml13\ev\r4a_render_lines.txt`、`r4b_render_lines.txt`、`r4a_core.log`、`r4b_core.log` |

## 一句话结论

菜单窗被直接销毁、切标签、退回设备页三种情形下停发闸都在 313–467ms 内释放（原因日志实测为 destroy），菜单保持打开则 2000ms 到点自动以 reason=timeout 释放；四种情形恢复后 Win 都能转发到 TC572 并拉出开始菜单。
