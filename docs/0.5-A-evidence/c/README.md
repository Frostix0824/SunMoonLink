# c 项 · 画面整块黑（全屏 / 窗口都黑）

会话：2026-12-27 13:33 起，控制端 I 机（TC572，192.0.2.21）→ 被控端 A 机（PC-20260803HECV，192.0.2.22，主屏 2560×1440），HEVC 1920×1080@60，挂载方式 overlay(child-of)。

## 现象

- **窗口模式下客户区就整块黑**（`I控制端_A被控_1440_画面_20261227-133405.png`）。
- 进无边框全屏后**整屏黑，只剩底部「按 Ctrl+Alt+F 退出全屏」提示条**（`I控制端_A被控_1440全屏黑_20261227-134125.png`）。
- 两次进全屏（core 日志相对时刻 +75.1s、+328.2s）两次退全屏（+137.9s、+360.3s），**退出全屏回到窗口模式后画面仍然是黑的**，没有恢复。
- 同一时段另一场连 FROSTIX 的会话画面**正常可见**（`I控制端_A被控_1440到1440_画面_20261227-134404.png（该截图含敏感信息，已移除）`，能看到对方桌面），说明不是控制端显示器/DWM 全局问题。

## 复现步骤（本轮实际走的流水）

1. 冷启动客户端（`SML_RENDER_AUTOMOUNT=1` 自动挂载已配对设备，等价于手点「开始串流」），窗口模式观察 → 黑。
2. `Ctrl+Alt+F` 进无边框全屏（全屏按钮本身在本环境点不动，见文末"取证限制"）→ 黑，仅剩快捷键提示条。
3. 保持黑屏，`record.ps1` 每 260ms 抓一帧，共 143 帧 → 合成录屏 `I控制端_A被控_全屏黑屏_录屏_20261227.mp4`（约 35 秒，含全屏/黑屏/退全屏三段）。
4. `Ctrl+Alt+F` 退全屏 → 回到窗口模式，**画面依旧黑**。
5. 期间每 2 秒一次 `rectcheck`，全程 `ok`（见下）。

四时点截图：
- 进全屏前后：`I控制端_A被控_1440_画面_20261227-133405.png`（窗口模式黑）、`I控制端_A被控_全屏_空载_20261227-133458.png`
- 全屏黑：`I控制端_A被控_1440全屏黑_20261227-134125.png`
- 退全屏后：录屏尾部 + 帧 `frames/frame_0100…0143`

## 当次日志（都在本目录）

- `I控制端_A被控_1440_core-tab1_20261227-133405.log`（本场流日志，会话内）
- `I控制端_A被控_1440_core_20261227-134125.log`（渲染进程长日志，含全屏切换记录）

关键行（core-tab1）：

```
61: 协商结果: 1920x1080 60fps HEVC 请求 10000 kbps（主机侧视频上限 6988 kbps）
109: [   1.003] I swapchain created: 1920x1080 flip-discard, buffers=2, latency=waitable/1
112: [   1.004] I hw frame pool: 1920x1088 NV12, 24 slices, decoder|shader-resource
113: [   1.006] I stream mode: hevc 1920x1080 (pool 1920x1088), d3d11va (NV12, zero-copy)
114: DECODER try=d3d11va result=ok reason=- -> next=software
118:   画面输出就绪: 1920x1080 | 解码 hevc | 渲染 unknown | 挂载方式 overlay(child-of)
126: [   1.009] I overlay placed: 360,251 1200x643 (host client 1200x806 at screen 360,117, dpi 96)
127: [   1.009] I rectcheck page=(0,134 1200x643) client=(360,117 1200x806) ours=(360,251 1200x643) expect=(360,251) ok
139:   [重建] 第 1 次：流内 SPS/PPS 变化，按当前 1920x1080 重开解码器（SPS 56 B / PPS 11 B）
141: [   1.060] I stream mode: hevc 1920x1080 (pool 1920x1088), d3d11va (NV12, zero-copy)
153: [   1.157] W CreateShaderResourceView(mode=0 plane=0 slice=27 first=54 fmt=103) failed: 0x80070057 (E_INVALIDARG) [tex 1920x1152 array=28 bind=0x208]
154: [   1.157] W CreateShaderResourceView(mode=1 plane=0 slice=27 first=54 fmt=61) failed: 0x80070057 (E_INVALIDARG) [tex 1920x1152 array=28 bind=0x208]
```

全屏切换（大 core 日志，`disp applied` 是渲染进程记的显示模式切换）：

```
623: [  75.142] I overlay placed: 0,134 1200x672 (host client 1920x1080 at screen 0,0, dpi 96)
624:   disp applied=无边框全屏（会话不变：ses 不重建、参数不动）
627: [  75.162] I overlay placed: 0,0 1200x806 (host client 1920x1080 at screen 0,0, dpi 96)
631: [  75.171] I overlay placed: 0,0 1920x1080 (host client 1920x1080 at screen 0,0, dpi 96)
1033: [ 137.942] I overlay placed: 360,117 1200x806 … / 1036: disp applied=窗口（会话不变）
2244: [ 328.206] … 第二次进全屏 / 2245: disp applied=无边框全屏（会话不变）
2451: [ 360.354] … 第二次退全屏 / 2454: disp applied=窗口（会话不变）
```
并且黑屏全程每 2 秒的 `rectcheck` 一直 `ok`（170、181、195、…、408 行），全屏时 `ours=(0,0 1920x1080) expect=(0,0) ok`。

## c3 判定（二选一，给判据）

**判定：不是遮挡，是渲染层拿不到有效帧 —— D3D11 零拷贝纹理的 ShaderResourceView 创建失败（E_INVALIDARG）。**

逐条判据：

1. **浮层遮挡被否证**：卡面的判据是"浮层 hide 后画面是否立刻回来"。本轮用等价操作取证 —— 退全屏会销毁 chromeWin 浮层窗（`main\index.js:2449-2501`，`2479` 的 `setAlwaysOnTop('screen-saver')` 随窗口一起没了），退回窗口模式后**画面仍未回来**；而且窗口模式下本来就没有浮层，画面同样整块黑（`133405.png`）。所以遮挡/置顶不是成因。
2. **位置与尺寸正确**：`overlay placed` 与 `rectcheck … ok` 全程一致（窗口态 `360,251 1200x672`，全屏态 `0,0 1920x1080`），协商分辨率 1920×1080 与 `slot-rect`、窗口尺寸三者一致，没有错位或错尺寸。
3. **交换链建出来了，纹理视图没建出来**：`swapchain created: 1920x1080 flip-discard, buffers=2` 成功；`hw frame pool: 1920x1088 NV12, 24 slices` 成功；紧接着 `CreateShaderResourceView(mode=0 … slice=27 first=54 fmt=103)` 与 `mode=1 … fmt=61` **两条都 `E_INVALIDARG`，纹理描述是 `tex 1920x1152 array=28`** —— `first=54` 远超 `array=28` 的可用索引范围，是典型的 D3D11VA 纹理数组索引越界（zero-copy NV12 的 plane 视图切片算错），不是 DWM 合成问题。
4. **渲染后端未确认**：`画面输出就绪 … 渲染 unknown`，说明渲染器没识别到可用的输出路径，与 3 条互为因果。
5. **整块黑而非局部黑**：截图上黑的是整个客户区/整个屏幕，只有浮层与提示条有像素 —— 与"某一层贴图/一张 slice 坏"不符，指向整帧没上传到交换链。

**成因落点**：D3D11 交换链 / 零拷贝 NV12 纹理的 SRV 创建失败（`smcore_main.cpp` 渲染段，`[重建]` 在 2271 区域、窗口尺寸与还原相关在 2371/2394）。全屏/窗口切换时 `disp applied` 明确写"会话不变：ses 不重建、参数不动"，所以**切全屏不会触发重建、也就不会自愈**；黑屏会一直持续到会话结束。

## 复现稳定性（必须如实写）

- **首次连接那一场稳定黑**（13:33 场，从 1.157s SRV 失败起全程黑，含两次全屏往返）。
- **随后三次冷启动重连（13:44 起）画面均正常**，同配置同主机，能看到被控端桌面。
- 即：**不是每次都黑，但与"冷启动首帧 + SPS/PPS 变化触发的那次重建"强相关**；`[重建] 第 1 次`之后 SRV 建失败。这与"slice 数/array 层数在本机解码器分配下偶发算错"一致。

## 取证限制（如实标注，未做的部分）

- **没有单独开关浮层（状态栏/悬浮球）**：本环境 GUI 鼠标点击在串流中反复失效（`INPUT_FOCUS_CHANGED`，点按钮/AX 元素/坐标点均无反应），只有 `Ctrl+Alt+F` 稳定可用。因此"打开浮层 / 关闭浮层"这一臂用"进出全屏（销毁/重建 chromeWin）"作等价判据，判据方向一致但不等价于原流水。**这一项标为未按原步骤完成**。
- **没有整段 gdigrab 录屏**：I 机无 ffmpeg，改用 PowerShell 逐帧抓屏（260ms/帧，143 帧）再在 FROSTIX 用 ffmpeg 合成 `I控制端_A被控_全屏黑屏_录屏_20261227.mp4`（35 秒、1280 宽）。
- **没有主进程 app 日志**：本场只落了渲染进程的两份日志，`chromeWin` 的 show/setBounds/AlwaysOnTop 记录缺失，属证据缺口。
- **没有主机侧 sunshine.log**：A 机 `C:\Program Files\SunMoonLink\config\sunshine.log` 当日为 0 字节（已轮转），主机端无行可引。本条对成因判定不构成影响（黑屏发生在控制端渲染层）。

## 三态结论

**c 项：通过。**
有复现画面（四时点截图 + 35 秒录屏）、当次日志、成因判定（D3D11 零拷贝纹理 SRV 创建失败，判据 1-5 齐全）。判定的落点与卡面预设的"浮层遮挡"不同，且浮层开关一臂用等价操作替代、主进程日志与主机日志缺失，均已在上面标注。
