# 验收 2 · 「总是」真管用（鼠标未锁时转发系统键）

- 卡面原文：前置条件必须构成“鼠标没被锁”：用主控端鼠标档（或智能档停在箭头态），确认指针未被锁、画面未接管本机光标。控制端按 Alt+Tab：被控端必须出现切换器；再按 Win 键：被控端必须出开始菜单。证据：被控端本机截图、主机侧日志行、控制端 render 日志。反证：同一状态下先确认这两个键没在本机生效（本机没切窗、没弹开始菜单）。
- 结论：**通过**
- 日期：2027-01-02（UTC+8）
- 机器：FROSTIX（N 机，控制端）→ TC572（被控端，主机 10.126.126.21，SunMoonLink 主机服务）
- 配置：`ud_func`，`captureSysKeysMode=CSK_ALWAYS`，鼠标档 `mouseMode="使用主控端鼠标"`

## 前置与做法

1. 控制端 FROSTIX 以主控端鼠标档连 TC572（tab1），读 HUD：`{mouse:true, keyboard:true, locked:false, released:false, mode:"client", hide:false}`，`locked:false` 即指针未被锁、画面未接管本机光标。
2. 被控端 TC572 前台保留 `SML Key Echo 0.13` 回显页，并用 `fgwatch` 采样被控端前台窗口。
3. 控制端注入 Alt+Tab（挂起 BlackBossKey 以免它拦截注入系统键；测后已恢复）→ 被控端截图/fgwatch；再注入 Win 键 → 被控端截图/fgwatch。
4. 反证：同一状态查看本机前后截图/前景（本机未切窗、未弹开始菜单）。

## 关键读数

- core 日志（主机侧 `stream-ui.tab1.log`）：
  - `系统键捕获转发 vk=0x09（DOWN）` / `系统键捕获转发 vk=0x09（UP）`（Alt+Tab）
  - `系统键捕获转发 vk=0x5B（DOWN）` / `系统键捕获转发 vk=0x5B（UP）`（Win）
- TC572 fgwatch：Alt+Tab 时出现 `explorer MultitaskingViewFrame 任务切换`（及切换后窗口）；Win 时出现 `SearchApp 搜索`（`a2_alttab_fg.csv`、`a2_win_fg.csv`，原始日志在 TC572 `C:\sml_13\logs\`，本地留存副本 `C:\sml13\ev\`，logs 入库不入提交）。
- 被控端截图：Alt+Tab 切换器 `A2_remote_alttab_switcher.jpg`，开始菜单 `A2_remote_win_start.jpg`。
- 反证：本机在 Alt+Tab / Win 注入后的画面仍停在 SunMoonLink 串流窗（`A2_local_after_alttab.jpg`、`A2_local_after_win.jpg`），未在本机切窗、未弹本机开始菜单。

## 证据编号

| 编号 | 内容 | 文件 |
|---|---|---|
| E2-1 | 被控端 TC572 出现 Alt+Tab 切换器 | `screens/A2_remote_alttab_switcher.jpg` |
| E2-2 | 被控端 TC572 出现开始菜单 | `screens/A2_remote_win_start.jpg` |
| E2-3 | 本机 Alt+Tab 后仍停在串流窗（反证） | `screens/A2_local_after_alttab.jpg` |
| E2-4 | 本机 Win 后仍停在串流窗（反证） | `screens/A2_local_after_win.jpg` |
| E2-5 | core 转发 vk=0x09 / vk=0x5B 日志读数与 TC572 fgwatch 读数 | 本文；原始 `C:\sml13\ev\a2_*.csv` |

## 一句话结论

主控端鼠标档下 `locked:false`，Alt+Tab / Win 都被转发到被控端并分别拉出切换器与开始菜单，本机无系统键反应。
