# 阶段1 · 零拷贝路径归因（不改代码，两场对照）

## 结论：走 **乙案**（默认场帧率没有被拖）

判据（卡面）：默认场比软件场低 10fps 以上 → 甲案；±3fps 内 → 乙案；中间 → 自述取舍。

实测：**默认 60.0 fps vs 软件 59.9~60.2 fps，差 0.0~0.2 fps**，落在 ±3fps 内 → **乙案**。
另一条同向证据：硬件路径的解码耗时反而更低（默认 `dec=0.1/0.2/0.4` ms，软件 `dec=2.8/3.1/7.2` ms），说明零拷贝 + video processor 这一串没有拖慢流水线；真正吃帧率的不是它。

## 两场环境（同一台控制端、同一被控端、同一参数）

- 控制端：FROSTIX（RTX 4060，`SML_RENDER_AUTOMOUNT=1` 冷启动 → 自动挂 A）
- 被控端：PC-20260803HECV（RX 5700，`198.51.100.178`，LAN 直连）
- 参数：`1920x1080@60`、`10000 kbps`（主机侧上限 `6988 kbps`）、`--codec-order av1,hevc,h264`（协商结果 `selected=hevc`）、音频 `mute-host on / stereo`、挂载 `--child-of` overlay
- 客户端：已安装 `0.4.1` 打包版（`C:\Program Files\SunMoonLink\SunMoonLink.exe`）
- 两场都是**客户端进程冷启动**（跑完 Stop-Process，下场重新起）

## 场1 默认（零拷贝 + video processor 兜底）`p1s1_默认`

| 项 | 读数 |
| --- | --- |
| 时间 | 15:18:06 启动，15:18:15 挂载成功（`SMLClaim ok`，`duration_ms=28`），15:18:22 进 borderless，15:19:05 回 window |
| stream mode | `[0.451] I stream mode: hevc 1920x1080 (pool 1920x1088), d3d11va (NV12, zero-copy)` |
| hw frames context | `[0.484] I hw frames context: 1920x1152, sw_format=nv12, is NOT our pool` |
| SRV 失败 | `[0.566] W CreateShaderResourceView(mode=0 plane=0 slice=27 first=54 fmt=103) failed: 0x80070057 (E_INVALIDARG) [tex 1920x1152 array=28 bind=0x208]`；`mode=1 … fmt=61` 同 → 本场共 **2 条** |
| frame path | `[0.566] I NV12 array texture cannot be sampled per plane; switching to the video processor (hardware NV12->BGRA, no CPU copy)` + `[0.567] I video processor conversion ready: NV12 1920x1080 -> BGRA (video engine, no CPU copy)` |
| VSTAT（逐条） | `收到=602 解码=601 显示=601 帧率=**60.1**`（dec=0.2/0.2/28.5）→ `收到=1203 … 60.0` → `收到=1803 … 60.0` → `收到=2403 解码=2402 显示=2402 帧率=60.0`，err=0 lost=0 |
| 画面 | 有内容：窗口 `meanL=29.8 sdL=37.2`、全屏 `meanL=33.6 sdL=34.7`、退全屏 `meanL=29.7 sdL=37.1` |

## 场2 强制软件解码 `p1s2_软件`

| 项 | 读数 |
| --- | --- |
| 启动方式 | 用户数据 `config.json` 写 `opts.decMode='sw'` → `main\index.js` 翻成 `--decoder-force software`（见 `render:mount 拉起 … --decoder-force software`），跑完该键已删除 |
| stream mode | `[0.480] I stream mode: hevc 1920x1080 (pool 1920x1088), software (CPU decode -> NV12/P010 upload)` |
| 解码器 | `DECODER selected=software hw=0` |
| hw frames context | 无此行（软件路径） |
| SRV 失败 | **0 条** |
| frame path | 无 video processor 行（软件解码直接 BGRA 上传） |
| VSTAT（逐条） | `收到=602 … 帧率=60.2`（dec=3.2/3.2/11.7）→ `收到=1202 … 59.9` → `收到=1802 … 60.0` |
| 画面 | 有内容：窗口 `meanL=29.7 sdL=37.2`、全屏 `meanL=33.5 sdL=34.8`、退全屏 `meanL=29.6 sdL=37.1` |

## 帧率与解码耗时对比（判据读数）

| 场 | 帧率（VSTAT 四连读） | dec 耗时（min/avg/max, ms） | SRV 失败行 |
| --- | --- | --- | --- |
| 默认（零拷贝 + video processor） | 60.1 / 60.0 / 60.0 / 60.0 | 0.1 / 0.2 / 0.4 | 2 |
| 软件（`--decoder-force software`） | 60.2 / 59.9 / 60.0 | 2.8 / 3.1 / 7.2 | 0 |
| 差 | **-0.2 ~ +0.2 fps（< 3）** | 硬件路径快 ~3ms | — |

判据成立：差值在 ±3fps 内 → **乙案**（不收新路径，只做收口：池对齐 + 不再每场打失败日志 + frame path 写清）。

## 为什么不是甲案（多说一句）

甲案的前提是"默认场帧率确实被拖"。实测默认场 60fps、`err=0 lost=0`、`队列峰值=1`，和软件场完全同档，硬件路径只在**解码耗时**上更快（少 3ms），并没有因为"退到 video processor"掉帧。所以没有必要为了零拷贝去新开 CopySubresourceRegion / NV12 单片 SRV 两条路径——那是拿新增复杂度换一个不存在的收益。

## 文件

```
p1s1_默认_1窗口_20261227.png / p1s1_默认_2全屏_20261227.png / p1s1_默认_3退全屏_20261227.png
p1s1_默认_app.log / p1s1_默认_core-tab1.log
p1s2_软件_1窗口_20261227.png / p1s2_软件_2全屏_20261227.png / p1s2_软件_3退全屏_20261227.png
p1s2_软件_app.log / p1s2_软件_core-tab1.log
```

## 记账

- 两场都是 FROSTIX→A（LAN），不是 0.5-B1 用的 I→A（EasyTier）。理由：本卡阶段2 的验收要 `fps ≥ 55`，而 I→A 走 EasyTier 时同一套路径只有 24-25fps（0.5-B1 组A 实测），那条链路本身跑不到 55，会把"改完有没有变好"淹没在网络波动里。改用 LAN 直连后两场都能稳定 60fps，判据才干净。**本卡没有归因 24fps 那件事**（0.5-B1 组A 的 24fps 与 0.5-A 现场 60fps 的差异仍未解释，属被控端/链路侧，不在本卡改动范围内，已记入结论的"未验证"）。
- 控制端串流窗内可见被控端桌面（被控端上残留一个早前 0.5-B1 的 SunMoonLink 窗口），截图为整屏抓取，画面内容正常非黑。
