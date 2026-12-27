# 0.5-B2 阶段2 · 收口（乙案）证据

- 基线：`70f6a9b`（`0.5-B1`），阶段1 提交 `27d8534`；本目录对应第二次提交（改动 + 复验证据）
- 环境：控制端 FROSTIX（RTX 4060，LAN）→ 被控端 PC-20260803HECV（RX 5700，`198.51.100.178`）
- 参数：`1920x1080@60`、`--bitrate 10000`（主机上限 `req=6988`）、`--codec-order av1,hevc,h264`（协商 `selected=hevc`）、音频官方实现、`mute-host on`
- 每场都是客户端进程冷启动（脚本 `Stop-Process` 收尾后再起），不是热重连

## 选案：乙案

依阶段1 读数：默认（零拷贝 + video processor 兜底）60.1/60.0/60.0/60.0 fps、`dec=0.1/0.2/0.4`；软件 60.2/59.9/60.0 fps、`dec=2.8/3.1/7.2`。差值 0.0~0.2 fps，落在 ±3 fps 内 → **乙案：不新增零拷贝路径，只收口池与日志**。

## 改了什么（三条，全部在 `core\src`）

1. `sml_decoder.cpp:118-129` `CreateFramesContext` 改为**不再自建解码池**：只把 device context（`BindFlags=DECODER|SHADER_RESOURCE`，在 `CreateHwDevice` 设）交给 d3d11va，让它按编码器要求自己分配可采样的数组纹理；`hw frame pool` 日志改成「allocated by d3d11va from coded WxH」。
   - 为什么：手搓池（24 片 / 1088 行）永远被绕过，实测池是解码器自建的 1920x1152 / 28 片，这就是每场 `is NOT our pool` 的来源；而按我们自己的片数算出的 plane SRV 索引（`slice*2+plane`）必然越界。
2. `sml_decoder.cpp:484-498`、`692-706` 首帧读数改为从纹理描述读真实片数：`hw frames context: 1920x1152, sw_format=nv12, pool allocated by d3d11va, array=28, bind=0x208`（`is NOT our pool` 这句不再出现）。
   - `sml_decoder.cpp:161 / 564 / 653` 三处 `codec_->hw_frames_ctx` 赋值加 NULL 保护（详见「中间崩溃」）。
3. `sml_renderer.cpp:387-399` `MakeSRV` 增加多片数组早退：`ArraySize > 1` 时不再尝试 per-plane SRV，只打**一次性 info**（`this notice prints once`），交调用方走 video processor；`407` 行 `FirstArraySlice = plane`（去掉 `slice*2+plane`）；`881` 行 `frame path` 日志改为**无条件打印**，video processor 路径现在也会写 `frame path: video processor (NV12 -> BGRA)`。

未动：`app\index.html`、`main\index.js`、host、`package.json`、buildVersion、tag、FEC、码率、编码协商、音频实现；`core\third_party\moonlight-common-c` 的 5 个既存改动原样保留。

## 复验读数（三场 + 终版复核一场）

| 场 | 启动 | SRV 失败行 | 池日志 | frame path | 末次 VSTAT | 全屏截图 meanL/sdL | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| p2s1 | 15:30:56 | 0 | `array=28, bind=0x208` | `video processor (NV12 -> BGRA)` | 收到=3002 解码=3001 显示=3001 帧率=60.0 dec=0.1/0.2/0.3 err=0 lost=0 | 33.8 / 34.8 | 有内容 |
| p2s2 | 15:31:5x | 0 | `array=28` | 同上 | 收到=3002 解码=3001 显示=3001 帧率=60.0 dec=0.2/0.2/0.3 err=0 lost=0 | 33.7 / 34.8 | 有内容 |
| p2s3 | 15:33:4x | 0 | `array=28` | 同上 | 收到=3002 解码=3001 显示=3001 帧率=60.0 dec=0.2/0.2/0.3 err=0 lost=0 | 33.8 / 34.9 | 有内容 |
| p2s7（回退临时改动后重建的终版复核） | 15:39:39 | 0 | `array=28` | 同上 | 收到=3002 解码=3001 显示=3001 帧率=60.0 dec=0.2/0.2/0.4 err=0 lost=0 | 33.8 / 34.9 | 有内容 |

- 三场主复验 fps：60.0 / 60.0 / 60.0（≥55 达标）；`array texture ... this notice prints once` 每场只出现 1 次；`CreateShaderResourceView` 失败行 0 条。
- 每场三张截图（窗口 / 进无边框全屏 / 退全屏）齐全，见 `p2sN_*_1窗口_20261227.png`、`_2全屏_`、`_3退全屏_`。
- 亮度读数为**原件 5120x1440**（脚本 4 像素步长，`L=0.299R+0.587G+0.114B`）；入库 PNG 已等比缩到 1600 宽以便仓库体积可控。

## 软件解码复跑（`--decoder-force software`）

`p2s4_软件`：`stream mode: hevc 1920x1080 (pool 1920x1088), software (CPU decode -> NV12/P010 upload)`、`DECODER selected=software hw=0`、`software decode ENGAGED: pix_fmt=yuv420p, frame 1920x1080`；SRV 失败 0 条；末次 VSTAT `收到=3003 解码=3002 显示=3002 帧率=60.0 dec=2.8/3.1/10.5 err=0 lost=0`；全屏截图 33.7/34.9 有内容。**软件路径未坏。**

## video processor 兜底的人工失败验证

- `p2s5_兜底验证`（临时把多片早退短路，让 SRV 真的去建）：`CreateShaderResourceView(mode=0 ... fmt=103)` 失败 1 条，随后 `mode=1` 的 R8/R8G8 平面视图**居然建成**（`frame path: R8/R8G8 plane views (zero-copy)`），60.2 fps，但全屏截图 meanL=63.1（正常场 33.8），画面明显不对 → 判为错误平面映射，**不作为可行路线采纳**（甲案路线2 若要试必须另立卡验证画面正确性）。
- `p2s6_兜底验证2`（临时把 SRV 格式改成不兼容的 `DXGI_FORMAT_R32_FLOAT`，让两次尝试都必失败）：`fmt=41` 两条失败 → `NV12 array texture cannot be sampled per plane; switching to the video processor` → `frame path: video processor (NV12 -> BGRA)` → `video processor conversion ready`；末次 VSTAT `收到=3002 解码=3001 显示=3001 帧率=60.0 err=0 lost=0`；全屏截图 33.8/34.9 有内容。**兜底能接住并正常出画。**
- 两次验证后临时改动全部回退，最终重建（hash `2480E1E6…`）又跑了 `p2s7_终版复核` 确认行为一致（SRV 0 条、一次性 info 1 条、60.0 fps）。工作区 `git status` 现在只剩两个源文件与 docs、以及既存的 `core/third_party/moonlight-common-c`。

## 中间崩溃（记下来，避免下次踩）

乙案第一版实现走的是「向解码器要池参数」（`avcodec_get_hw_frames_parameters`）路线，两场都 `exit code 3221225477`（0xC0000005）：`attempt_crash\attempt1_core-tab1.log` 里能在 `hw frame pool` 之前断掉。改成「不自建池」后仍崩（`attempt2_*`），定位到 `codec_->hw_frames_ctx = av_buffer_ref(framesRef_)`：`framesRef_` 为 NULL 时 `av_buffer_ref` 会解引用空指针。加 `framesRef_ ? av_buffer_ref(framesRef_) : nullptr` 后正常。这两个日志留作证据，对应截图已删（它们不含有效画面）。

## 偏离记账

1. 复验用 FROSTIX → A（LAN）而不是 B1 的 I → A（EasyTier）：同一条路径在 EasyTier 上只有 24-25 fps（0.5-B1 读数），达不到本卡 `fps ≥ 55` 的判据，会把改动效果淹没在网络里。24 fps 的成因未归因，属被控端/链路侧，本轮不处理。
2. 装机方式是**本地替换** `C:\Program Files\SunMoonLink\resources\core\smcore.exe`（不打包、不打 tag）：原件已备份 SHA256 `45A723F48AC513C6DEA162674F0651AA2240B9C414048E14BEDF8F9B9F25C119`（1,296,384 B），收尾已还原。三场主复验与终版复核用的构建分别 `6F1F650E…`（1,297,408 B 前后）与回退后重建 `2480E1E6…`。
3. 截图入库为 1600 宽缩图，原件留在本机 `C:\Users\26736\sml05b2_shots_full\`（与 0.5-B1 同样的「大图不入库」口径）；`*.log` 与 0.5-B1 一样需 `git add -f`。
