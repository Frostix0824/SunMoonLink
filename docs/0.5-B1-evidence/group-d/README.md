# 组D · 换机器交叉（A 控制端 → I 被控端）

## 结论：**未验证**（A → I 方向被 I 机主机侧 VDD 拦住，未能形成一场串流）

按卡面做的 A → I 交叉**跑不成**：A 机冷启动自动挂载 `--host 192.0.2.21` 后，core 拉 `/launch` 被 I 机主机拒绝，两次 attempt 都在 0.4 秒内退出。

- A 机 app 日志（`d1_app.log`）：`render:mount 拉起 key=tab1 pid=3912 args=--host 192.0.2.21 ... --codec-order hevc,h264 --decoder-priority d3d11va,software` → `render:mount 退出 key=tab1 code=3` → `core: /launch OK | /launch 没有给出 RTSP 会话 | 失败` → `自动重连终态 key=tab1 reason=host_no_app message=主机上没有可启动的应用`（第二次 attempt：pid=3320，同样 code=3、同样 reason）。
- I 机主机侧根因（`I机主机日志_VDD拒绝_20261227.log`）：`14:54:16 Launcher request from IP: 192.0.2.22` 后立刻 `Error: [VDD] 拒绝开始会话（采集未启动）：虚拟屏未能恢复，请跑修复（读不到快照且宿主没能把设备收回禁用态）[src/nvhttp.cpp:649:launch]`；同型错误自 `2026-12-26 22:01` 起就存在（`vdd_extend.cpp:1608:set_block`、`1627:fail`），不是本次新引入。
- 修复需要管理员权限（`Restart-Service SunshineService` 被拒："Cannot open 'SunshineService' service"；VDD 修复要管理员令牌），本会话未执行，也不该在本卡里动主机。
- 因此 `d1_窗口_20261227.png` 是**失败场的窗口图**（画面里没有串流内容，`meanL=26.2 sdL=19.9 nearBlack=25.6% veryBlack=20.9%`），**没有**全屏/退全屏图——本组按卡面判据记 **未验证**，原因如上。

## 补充交叉臂（不是卡面那条，仅作对照）

A 机做不了被控端，另一条方向是 **FROSTIX（RTX 4060，192.0.2.2 / LAN 198.51.100.178）当控制端 → A 机当被控端**，走 LAN：

| 项 | 读数（`d2_core-tab1.log`） |
| --- | --- |
| 协商结果 | `CODEC order try=av1 host_support=no -> next=hevc` / `try=hevc ... -> selected=hevc`；`1920x1080@60 10000 kbps`，上限 `6988 kbps` |
| stream mode | `[0.431] I stream mode: hevc 1920x1080 (pool 1920x1088), d3d11va (NV12, zero-copy)`（L115）；`DECODER selected=d3d11va hw=1` |
| hw frames context | `[0.464] I hw frames context: 1920x1152, sw_format=nv12, is NOT our pool`（L150），`array=28` |
| SRV 失败 | 同样两行 `E_INVALIDARG`（L153-154），同样被 `video processor conversion ready`（L156）兜底 |
| VSTAT（末行） | `recv=876 req=6988 err=0 gap=32 ses=1 host=8.5/8.6/8.7 dec=0.2/0.2/0.4 q=0.9/1.9/2.4 收到=1202 解码=1201 显示=1201 队列峰值=1 帧率=60.0 分辨率=1920x1080`（L276） |
| 画面 | 不黑、有内容：窗口 `meanL=29.6 sdL=36.7`、全屏 `meanL=33.6 sdL=34.7`、退全屏 `meanL=29.7 sdL=36.7`（5120×1440 双屏截屏，黑占比高是因为两张屏本身大片是深色桌面/壁纸） |

**这条臂不能替代卡面的"驱动/视频处理器是不是 I 机 Intel 侧特有"这一问**：它换掉的是控制端的渲染显卡（NVIDIA），被控端仍是 A 机；而"渲染在哪台机器发生"才是黑屏嫌疑点所在，所以这条臂的回答是"在 4060 上渲染、同样 SRV 失败、画面正常"，属于旁证。

## 文件

```
d1_窗口_20261227.png / d1_app.log / d1_core-tab1.log        ← A→I 失败场（窗口图 + 两份日志）
I机主机日志_VDD拒绝_20261227.log                              ← I 机主机侧 VDD 拒绝原文
d2_窗口_FROSTIX连A_20261227.png / d2_全屏_FROSTIX连A_20261227.png / d2_退全屏_FROSTIX连A_20261227.png
d2_app.log / d2_core-tab1.log                               ← FROSTIX→A 补充臂
```

（d1 的应用日志取自 A 机 `C:\Users\Administrator\AppData\Roaming\SunMoonLink\logs\app-20261227.log` / `core-tab1-20261227.log` 当次内容，重命名落盘；d1 无全屏截图，因为根本没进到画面。）
