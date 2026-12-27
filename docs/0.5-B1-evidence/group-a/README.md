# 组A · 复现默认路径（I 控制端 → A 被控端，冷启动首场）

## 结论：**未验证**（首场黑在本轮未复现）

按要求跑了两次真正的冷启动首场（关客户端 → 确认被控端无残留会话 → 重开 → 首场连接 → `Ctrl+Alt+F` 进无边框全屏 → 截图 → 退全屏 → 截图），**两场都不黑**。按卡面判据"一次都没黑 = 未验证（并注明首场黑在本轮未复现）"，本组记 **未验证**。

另有一条硬缺口：`--dump-back` 无法从 app 侧注入（`main\index.js` 的挂载参数是写死列表，不透传 `--dump-back`；asar 内可注入的环境变量只有 `SML_*` 那几个，没有能带 `--dump-back` 的），因此本组**没有 back_xxx.bmp**。back 回读证据落在 `group-c\dumpback\`（core 独立运行 + 自建宿主窗口，见组C 的偏离记账）。

## 两场读数

场1（本地 14:47:56 冷启动，`a1_*`）：

| 项 | 读数 |
| --- | --- |
| 协商结果 | `CODEC order try=av1 host_support=no (codecModes=0x301) -> next=hevc` / `try=hevc host_support=yes -> selected=hevc`（core L24-25）；请求 `1920x1080@60 10000 kbps`，主机侧上限 `6988 kbps`（L3、L6） |
| stream mode | `[0.883] I stream mode: hevc 1920x1080 (pool 1920x1088), d3d11va (NV12, zero-copy)`（L113）；`DECODER selected=d3d11va hw=1`（L115） |
| hw frames context | `[0.935] I hw frames context: 1920x1152, sw_format=nv12, is NOT our pool`（L151）；同段 SRV 行给出 `tex 1920x1152 array=28` → **array=28**，且明确"不是我们的池" |
| SRV 失败 | `[0.936] W CreateShaderResourceView(mode=0 plane=0 slice=27 first=54 fmt=103) failed: 0x80070057 (E_INVALIDARG) [tex 1920x1152 array=28 bind=0x208]`（L154）；`mode=1 plane=0 slice=27 first=54 fmt=61` 同（L155） |
| frame path | `[0.979] I video processor conversion ready: NV12 1920x1080 -> BGRA (video engine, no CPU copy)`（L157）→ **video processor 兜底** |
| VSTAT（末行） | `recv=613 req=6988 err=0 gap=58 ses=1 host=8.5/8.5/10.2 dec=0.4/1.0/1.5 q=1.1/1.9/12.0 收到=1465 解码=1464 显示=1464 队列峰值=1 帧率=25.4 分辨率=1920x1080`（L552） |
| 画面 | 不黑。窗口 `meanL=72.2 sdL=46.4 nearBlack=4.6% veryBlack=0.2%`、全屏 `meanL=40.8 sdL=26.6 nearBlack=2.6% veryBlack=0%`、退全屏 `meanL=72.0 sdL=46.2 nearBlack=4.6%` |

场2（本地 14:49:19 冷启动，`a2_*`）：结构同上，`stream mode ... zero-copy`（L141）、`hw frames context: 1920x1152 ... is NOT our pool`（L150）、两行 SRV `E_INVALIDARG [tex 1920x1152 array=28]`（L153-154）、`video processor conversion ready`（L156）、VSTAT 末行 `收到=489 解码=488 显示=488 队列峰值=1 帧率=24.0`（L276）。**不黑**：窗口 `meanL=72.1`、全屏 `meanL=40.8`、退全屏 `meanL=70.6`。

两场都没有出现"整块黑"或"局部黑"，进/退全屏画面一直有内容，无"退全屏才恢复"的现象。

## 文件

```
a1_窗口_20261227.png / a1_全屏_20261227.png / a1_退全屏_20261227.png
a1_app.log / a1_core-tab1.log / a1_render.log（1.6 MB 原始，主体是 probe 噪声）/ a1_render_extract.log（6482 B，去噪版）
a2_窗口_20261227.png / a2_全屏_20261227.png / a2_退全屏_20261227.png
a2_app.log / a2_core-tab1.log
```

截图亮度为全图采样（4 像素步长，`L=0.299R+0.587G+0.114B`）。

## 与卡面的偏离

1. 缺 `back_xxx.bmp`：`--dump-back` 无 app 侧注入通道（原因见上），本组没有产出。
2. 客户端是已安装的 `0.4.0-beta.1` 打包版，不是从仓库源码起的 dev 版；卡面未指定起法，按 0.5-A 同一套环境沿用，便于与 0.5-A 的 c 项日志逐行对照。
