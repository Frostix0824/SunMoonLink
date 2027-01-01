# 0.11 卡 11/11 收口：出包硬门禁 + 冒烟 11~16 + 0.10 欠账 B01 补验

- 时间：2027-01-01（UTC+8），真机 FROSTIX（主屏 2560×1440@100%，二屏 1707×1067@150%），被控端 A `192.168.31.178`、I `10.126.126.21`
- 出包后再以开发态（`SML_DEV=1 SML_DEV_HOST2=1 --remote-debugging-port=9333`）连 A + I 冒烟；跑完已关客户端，无残留 electron/smcore 进程
- 本目录：`logs/` 原始读数，`scripts/` 取证脚本，`screens/` 少量主证截图（其余过程截图不入库，沿用 card10 `screens/.gitignore` 白名单写法）

## 1. 出包硬门禁（logs/build_gate.txt）

| 项 | 值 |
|---|---|
| `dist\SunMoonLink-Setup-0.11.0-beta.1.exe` | 223,169,694 字节，2027-01-01 13:50:17，SHA256 `AD81734552A2AC7DF2D24CA5A9E42264348E0C58540D5841A0884D922B613A1A` |
| 安装包 FileVersion / ProductVersion | 0.11.0.1 / 0.11.0-beta.1 |
| 包内 `resources\core\smcore.exe`（7za 从安装包解包） | 1,378,304 字节，SHA256 `506F1E360A68F8EE9E0285E61FE8F3CB82C9C709F9EE9D345E726BD6B506782D` |
| 本地 `core\build\Release\smcore.exe` | 1,378,304 字节，2027-01-01 13:04:50，SHA256 `506F1E360A68F8EE9E0285E61FE8F3CB82C9C709F9EE9D345E726BD6B506782D` |
| 硬门禁 | 两边字节数 + SHA256 逐字符一致 → 通过 |
| 包内 `resources/host-setup.ps1` | `InstalledBy = 'SunMoonLink installer 0.11.0-beta.1 (0.11)'` |
| 构建日志末尾检查 | `[host-check] OK packaged host 二进制与清单 active=release-0.4-52 一致 size=311,682,432 sha256=B444F26C…`、`[template-check] OK`、`[vdd-check] OK packaged`（三条 OK 原文见 logs/build_gate.txt） |

## 2. 冒烟 11~16（开发态，两路会话：主窗 tab3=I 可见 / tab4=A 或独立窗 h1=A）

| # | 项 | 读数 | 证据 |
|---|---|---|---|
| 11 | 跨屏 | 独立窗 h1 真实鼠标从主屏 (1200,416) 拖到二屏 (-1300,400)：`displayId 3560857889→1528179767`、`dpr 1→1.5`、slot css `0,36,960,564 → 0,36,962×565.33`、rect `0,54,1443×848`；smcore PID 30436(A)/10776(I) 前后不变，无重连/无 stop；core rectcheck 随新矩形重算（窗口落定瞬间有 `CLAMPED` 中间态） | logs/smoke11_before.txt、smoke11_after.txt、smoke11_core_tail.txt |
| 12 | 一边全屏一边窗口 | ① h1 全屏：`detachedFs=true bounds=-1707,0,1708×1067 resizable=false`，主窗仍 `680,293,1200×806 windowed`；点主窗标题栏后主窗 `topmostOwned=true`、h1 `false`，h1 仍 `fullscreen=true` 未被顶掉。② 反向：主窗全屏 `0,0,2560×1440`，h1 仍窗口态 `bounds=-806,387,964×603` 且继续出画面 | logs/smoke12_a_det_fs.txt、smoke12_b_main_clicked.txt、smoke12_c_det_exit.txt、smoke12_d_main_fs.txt |
| 13 | 任务栏独立 + 关窗无残留 | 关窗前：electron 可见有标题顶层窗 4 个，任务栏按钮候选 2 个（主窗 0x4011DC + 独立窗 0x750D60）；关独立窗后：顶层窗 2 个（只剩主窗 + 其全屏浮层），任务栏候选 1 个（只剩主窗），无残留黑窗；smcore 30436 退出只剩 10776；A 主机 `/cancel 第 1 次 -> status=200 cancel=1`，结果「主机已释放应用（配对保留）」 | logs/smoke13_before.txt、smoke13_after.txt、smoke13_close_log.txt |
| 14 | B14（连开 20 次菜单） | 渲染层 `opens:20 / closes:20`；t07 新增 40 行 `MENUGATE`（on=1 20 行 / on=0 20 行，成对）；收起后真实鼠标点画面 + 真按 A：core 收到并转发——`[输入] 键盘 转发 2 次 最后 VK 0x41`、`绝对模式 落点 1282,721 原始 down 2 门 激活=1 接管=1 可见=1 暂停=0`，无「输入整片停发」 | logs/smoke14_menugate.txt、smoke14_core_input.txt |
| 15 | 幽灵会话 | 关活动标签 tab3(I)：`/cancel armed … count=0` → `/cancel 第 1 次 -> status=200 cancel=1` → `结果: 主机已释放应用`；`[CANCEL] sent … count=0 result=ok` 只 1 次，A 路（tab1 隐藏 ready）不被打断；33 秒内无新 smcore 派生，前后 smcore 列表只剩 A(30436)；主机已释放应用无残留会话 | logs/ghost_test.txt |
| 16 | 0.10 三条复测 | ① 居中提示框：全屏下 Ctrl+Alt+Enter 释放鼠标，prompt `鼠标已释放（智能档）· 再按 Ctrl + Alt + Enter 或点击画面恢复`，rect `x=1067.93 y=694.54 w=424.14 h=50.92` → 中心 (1280.00,720.00) = 2560×1440 正中，`screens/smoke16_prompt_center.png`；② 状态栏 1 秒链路：`cTime` 8 次跳变间隔 1011/1006/1007/1006/1010/1011/1005 ms（均值 1008 ms），`cFps` 6 次跳变间隔均为 ~1006 ms 的倍数；③ 全屏菜单位置：点悬浮球 `ballMenu=true`，点画质后 `MENUOPEN ok=1 host=main type=anchor win=1134,126,378,231 anchor=1135,89,80,32 vflip=below vp=0,0,2560,1440`，与 0.10 读数同构，`screens/smoke16_fs_menu.png` | logs/smoke16_*、screens/smoke16_* |

## 3. 0.10 欠账 B01 补验（0.10 账 4.9「多台同时串流真掉帧提示」）

- 现场：主窗 tab4=A 当前可见（ready，2560×1440@31fps）+ tab3=I 隐藏 ready，两路分属不同设备同时在线（logs/b01_session_state.txt）。
- 制造真掉帧：临时挂起 A 路 smcore 的接收/解码线程 tid 8832 1.5 秒（`s_suspend_thread.ps1`，`13:45:18.255 suspend → 13:45:19.763 resume`）；此前尝试整进程挂起、CPU 抢占、Windows 防火墙阻断 UDP 均未让 core 记到 `lost`（失败尝试只留过程记录 logs/b01_fw.txt、b01_suspend*.txt，均无提示、不充数），防火墙已于 finally 还原（Private=False）。
- 读数：该 10 秒 VSTAT 窗口 tab4 `fr=264 lost=50`（丢帧率 50/(264+50)=15.92% > 1% 阈值），tab3 同窗 `fr=245 lost=0`；渲染层 `bwWarnCount=1`，中央提示框只出现 1 次 `多台同时串流，带宽吃紧`（kind=info，rect `x=504.75 y=312.04 w=190.5 h=50.92` → 视口 1200×675 正中 (600,337.5)，3 秒后 fade=true）；其后两个窗口 lost=0 未再提示（logs/b01_watch7.json、b01_prompt_state.txt、screens/b01_bandwarn_prompt.png）。
- 结论：**通过** —— 双设备并行下真掉帧只出一句真提示，阈值与限次按代码口径生效。
