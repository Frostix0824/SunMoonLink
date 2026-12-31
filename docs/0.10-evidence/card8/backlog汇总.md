# SunMoonLink 0.10 卡 2~卡 8 Backlog 汇总（供卡 9 收口文档直接引用）

> 归属三分：**本版遗留** = 0.10 正式版文档里要如实写明的遗留/未验证欠账；**后续版本** = 建议后续版本排期处理；**需用户裁决** = 需要枫思拍板口径。

| 编号 | 来源 | 一句话说明 | 归属 |
|---|---|---|---|
| B01 | 卡 2 / 卡 8 | 「多台同时串流真掉帧提示」因客户端 `autoMountSoon()` 强制单路（切标签会 `videoUnmount` 其它路）而不可达，总验收第 5 项只能记“未验证 + 结构性环境原因”。 | 本版遗留（未验证欠账，待多路并行版本补验） |
| B02 | 卡 2 | 取证时若用 Win32 临时把主窗置顶，chromeWin `showInactive` 后偶发 `visibilityState=hidden`/画面不重绘（正常桌面未复现）。 | 后续版本 |
| B03 | 卡 2 / 卡 6 | 菜单窗 `index.html?menu=1` 仍加载同源整页实例（卡 6 已给各 init 入口加 `IS_MENU_WIN` 守卫，但整页冗余初始化未彻底收口）。 | 后续版本 |
| B04 | 卡 2 | 「鼠标已锁定 · 按 … 释放」提示文案分支当前难以触发（从已释放按回锁定显示“鼠标已恢复（智能档）”），需确认文案/触发边沿口径。 | 需用户裁决 |
| B05 | 卡 3 | 既存单测漂移（HEAD 亦如此）：`main/autopick-selftest.js` 第 19 项起 `resW is not defined` 崩溃；`main/bitrate-hint-selftest.js` 第 7 项 `framesOfRow is not defined` 崩溃且 8a/8b 已 FAIL。 | 后续版本 |
| B06 | 卡 3 | `VSTAT1 win=` 固定字面量 1000，无 AU 卡顿时实际 `elapsed1` 可能略大于 1000，缺实际窗口时长输出。 | 后续版本 |
| B07 | 卡 3 / 卡 4 | 全屏状态栏模式文案 `#cMode` 显示「物理屏 · 未选屏幕」（沿用既有 rMode 文本），观感像未选屏。 | 后续版本（本版记录） |
| B08 | 卡 3 | 设置页开关保存 `statFull` 的真实点击持久化流程本卡未覆盖（只用运行时状态验证过）。 | 本版遗留（未覆盖项注明） |
| B09 | 卡 3 | A 机桌面资源管理器窗口位置被取证拖动改变（无功能影响，取证环境残留）。 | 本版遗留（环境备注） |
| B10 | 卡 4 | 隐私屏字段真实开启场景未另测：`S.tg.privScreen` 在 `UNAVAIL_TG` 下恒 false，现统一诚实显示 `—`。 | 本版遗留（环境限制） |
| B11 | 卡 4 | 帧合并字段真实发生帧合并的流中未复测（本场 `mg=0`，仅用测试态验证显隐通路后还原）。 | 本版遗留（环境限制） |
| B12 | 卡 4 | 旧配置规范化只在内存生效，磁盘要等下一次保存才写回新键（非错误）。 | 后续版本 |
| B13 | 卡 5 | 主机侧 `sml_gamepad.h/.cpp` 给 `GamepadStart` 加 `menuGate` 指针并在 `CanSend()` 拦截，超出卡面点名的键盘/鼠标拦截点，请确认口径。 | 需用户裁决 |
| B14 | 卡 5 | `sml_input.cpp` 的 `menuSwallowLeftUp_` + `Tick`/`OnRawInput` 的 `NoteInput` 加 `!menuGate_` 是首轮实测暴露的两处必需补丁（否则关菜单那一下漏左键抬起/光标被拉走），请知悉确认。 | 需用户裁决 |
| B15 | 卡 5 | `S.tg.privScreen` 是死键（被 `UNAVAIL_TG` 掐掉），设置页隐私屏说明仍写“本版不会让被控端屏幕变黑或遮挡”；真做需主机侧状态可读。 | 后续版本 |
| B16 | 卡 5 | 旧配置若曾勾过 `statFields.priv:true`，升级后仍会勾着（内容诚实为 `—`），未做旧值迁移清理（默认值已是 false）。 | 后续版本 |
| B17 | 卡 5 | 无边框全屏切换偶尔出现主窗只挪到 (0,0) 却仍是 1200×806（`setResizable(false)` 后 `setBounds` 被 Windows/Electron 忽略的时机问题）。 | 后续版本 |
| B18 | 卡 5 | `MenuGate` 的 `HitOwnPicture()` 依赖 `WindowFromPoint` 命中本进程 overlay/host 窗；将来菜单窗改为同进程渲染或加子窗口时需复核判据。 | 后续版本 |
| B19 | 卡 5 | 验收用 A 机常驻 `C:\card5\{target.ps1,serve.ps1,ctl.ps1}` 与 CARD5 TARGET 窗、取证脚本可收尾关闭/清理。 | 本版遗留（清理项） |
| B20 | 卡 6 | 全屏悬浮球位置未随窗口→全屏重排（实测全屏 ball 仍在 `1128,26` 附近，未贴右上默认；卡 8 待确认项 d 确认本版不修）。 | 后续版本（本版不修） |
| B21 | 卡 6 | A 机动态壁纸导致裸截图像素比对不可用（已改用 `C:\card6_static.ps1` 全屏静态棋盘+色块取证；脚本滞留在 A 机）。 | 本版遗留（环境备注） |
| B22 | 卡 6 | 窗口模式主进程 `getBounds()` 报 680,293,1200,806，而 Win32 可见窗/渲染器实际 672,293,1216×814（inner 1200×806），属 Electron 无边框既有 8px quirk；全屏无此差。 | 后续版本 |
| B23 | 卡 6 | `menuAvoidBottomCss` 的 `standaloneMenuActive` 短路范围变大，全屏下 `.fmenu/.fsub` 分支也被一起短路；如需恢复浮窗底边避让需拆开 `#rmenu/#rsub` 与 `.fmenu/.fsub` 的短路条件。 | 后续版本 |
| B24 | 卡 7 | Windows 焦点状态陈旧：脚本/后台启动 Electron 后用户未真实点过窗口时 `BrowserWindow.getFocusedWindow()` 会陈旧返回 mainWindow；之后真实点一下窗口才一致。 | 后续版本 |
| B25 | 卡 7 | 「切走且无 blur」在 Windows 脚本 `SetForegroundWindow` 下无法构造，纯巡检抓切走的端到端路径未单独验证（away 态无 blur 的兜底巡检已验证）。 | 后续版本 |
| B26 | 卡 7 | owned topmost 窗降级 `setAlwaysOnTop(false)` 会把 owner 顶到普通层最顶；现用让位时临时 `setParentWindow(null)` 摘 owner、回来再挂回绕过，以后动 menuWin owner/层级需注意。 | 后续版本 |
| B27 | 卡 7 | 置顶巡检不是常驻：`topmostWatchNeeded()` 三条件（已让位/菜单窗可见/浮层可见）都不成立时不查；正常窗口模式 ours 状态若焦点悄悄离开且无 blur 抓不到（当前 Windows 实测切走都会发 blur）。 | 后续版本 |
| B28 | 卡 8 | 全屏下用 **Esc** 关菜单后前台短暂为空，TOPMOST 巡检判 away（chromeTop=0、MENUGATE off）；状态栏仍可见，但此时若马上再开菜单会被 ~50ms 内自动 `menuHide` 收起，需先点一下画面把主窗拉回前台才能再开（本卡全屏清洁取证已改用“点画面关菜单”并在 8.2 通过；Esc 路径记 backlog 本版不修）。 | 后续版本 |

## 已关闭 / 不作 backlog 的条目（避免卡 9 误抄）

- 卡 6 #1：`writeRenderLog` 未落盘是误解——实际写到 `D:\dev\SunMoonLink\core\build\t07-render.log`，无需改代码。
- 卡 6 #3：菜单窗 `?menu=1` 全屏开菜单把主窗 inner 拉回 1200×806 的问题，卡 6 已加 `if(IS_MENU_WIN) return;` 守卫修复。
- 卡 7 #3（“窗口模式下右键 chrome 状态栏设置面板不触发”）：**卡 8 8.1 已证伪**——窗口模式状态栏是主窗 `.rstat`（在画面槽上方独立一行，槽顶 134 > 栏底 121.5），chromeWin 默认隐藏；真机右键中心/左/右三处均弹出 stat 面板（MENUOPEN win=1109,420,348,492），卡 4 的 05a 成立，无需另立卡。
- 卡 7 #6：取证时用 IPC 直接改窗口模式导致页面状态不同步，属非产品路径，不计 backlog。
- 卡 4 #3：全屏点击画面收起菜单属卡 5 范围，卡 5/卡 6 已实现并由卡 8 耦合点 3 复核通过。
