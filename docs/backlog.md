# 待办（backlog）

## 0.3-10 · `--pair --web` 自动提交 PIN 走不通

**现象**：`smcore --pair --web user:pass` 在本项目的 Sunshine fork 上必然失败，只能人工在主机上批准。

**根因（2026-12-12 实测）**：

1. `core/src/smcore_main.cpp` 的 `WebCall()`（约 479 行）对 47990 发 **HTTP Basic** 头（`Authorization: Basic base64(user:pass)`）。
2. 本 fork 的管理面已改成会话制：`POST /api/auth/login {username,password}` 拿 cookie + csrf，Basic 头不被接受。
3. 因此 `--web` 拿不到登录态，提交 PIN 的调用被拒；这跟「主机没设过 web 账号密码」是两件事，设了也一样不通。

**可行路线（已验证）**：主机本机（回环）用
`POST https://127.0.0.1:47990/api/pin {"pin":"0000","name":"<客户端名>"}`
带 `X-Sunshine-Local-Token: <config\local-auth.token>`，无需会话登录。2026-12-12 实测 C→B 配对成功（`SMLPAIR result=ok`）。
详见 `docs/基地版配对接口.md`。

**要做的**：把 `--web` 改成走 `X-Sunshine-Local-Token`（或 fork 的会话登录），并明确 token 的跨机传递方式与安全边界；在此之前，产品侧不承诺「无人值守自动配对」。

## 0.3-11 · 安装包缺 `assets\web`：主机侧管理页整页不可用（排批次 2 之前）

**现象**：B 机（TC572）打开 `https://127.0.0.1:47990/` 只出登录页，并提示「Sunshine 安装不完整：网页界面的文件缺失（assets\web），请从控制面板点修复或重跑安装程序」。

**影响**：主机侧用户点不了「允许配对」、看不到管理页，等于装了个半成品；配对只能走 `/api/pin`（见 `docs/基地版配对接口.md`）。

**判定**：安装器漏打 `assets\web`，不是主机环境问题。

**要做的**：
1. 查 `installer\` 的打包清单，确认 `assets\web`（及其依赖 `assets\` 其它静态资源）是否被包含；
2. 装完自检：`47990` 首屏不是「安装不完整」提示，`/api/config` 能 200；
3. 加一条装机后冒烟（管理页首页 200 + 关键静态资源 200），纳入批次 2 验收。

**优先级**：排在批次 2 之前。

## 0.3-12 · 流内 SPS/PPS 触发客户端重开解码器（优先级高于 0.3-02b 收尾，另开会话）

**现象/根因**：客户端收到流内 SPS/PPS 就销毁并重建解码器，把「个别帧损坏」放大成「整场冻住」。0.3-02b 降码率只能减少丢包与 IDR 频率，消不掉这个放大机制；T02 完成后改善大概率有限，最终靠本卡。证据：`docs/0.3-01-evidence/20261212-定位实验ABC.md`（SPS 102 次/60s 与 IDR 请求同频，主机编码器只建一次）。

**修法要点（另开会话执行，不在 0.3-02b 会话做）**：

1. 流内 SPS/PPS 若分辨率、色深、profile 均未变 → 只更新参数集，不销毁解码器；
2. 只有参数真变化才重建，重建必须打日志（旧/新参数、触发原因）；
3. 重建时不清空已解码参考帧队列，避免多冻几百毫秒。

**关联**：`docs/0.3-02b-码率解耦.md` §6 后续依赖。

## 0.3-13 · 统计行要区分「帧合并」与「缺帧」

**现象**：静止桌面场帧率显示 28 fps，用户会误判成卡顿。实际是内容静止时编码器合并重复帧（本次五段场「同字节数」占比 94.7%→97.5%），不是丢帧。

**修法要点**：统计行把「收到帧数 / 去重后帧数 / 合并帧数 / 缺失帧数」分开输出，界面只展示「有效刷新 fps」，并在合并占比高时标注「帧合并」而非降低 fps 展示。

**证据**：`docs/0.3-01-延迟实测.md` §6、`docs/0.3-01-evidence/20261212-定位实验ABC.md` §5–6。

## 0.3-09 · 每次串流在被控端弹一个空 cmd（已修并实测）

**谁加的 / 为什么**：不是 Git 提交带进来的——`host/`（打包输入）整个目录被 `.gitignore` 第 45 行 `/host/` 排除，`git log -S "start cmd.exe"`、`git log --all -- "*apps.json"` 全空。文件时间线显示这条 `"detached": ["cmd","/c","start","cmd.exe"]` 最早出现在 2026-12-09 18:28 的出包/安装环节，2026-12-09 22:16 又在 0.2-07 出包验收的临时目录 `%TEMP%\smk-accept\hostdir\config\apps.json` 复现，之后随安装包进 `Program Files` 的 `config-template` 与 `config`。定性：**0.2-07 验收时拿它当「detached 能不能拉起进程」的探针，后来被当成默认模板发出去**，不是防锁屏/保休眠（`docs/功能完成度.md` 已写明防休眠只是 UI + 存配置，代码里没有 powercfg / SetThreadExecutionState 手段）。

**真实机制**（比卡片描述更糟）：`src/process.cpp:329` 是 `for (auto &cmd : _app.detached)`，数组里每个元素各 spawn 一次，所以 `["cmd","/c","start","cmd.exe"]` 是 4 次启动：`cmd` 成功（弹出交互式控制台且不随会话关闭）、`/c` 与 `start` 找不到（`Unable to find executable [x]` + `Invalid argument`）、`cmd.exe` 偶尔再报一次错。原意「暗中 start cmd.exe」一次也没成功过。

**现在怎么处理**：三处全部删掉 `detached`，只留「桌面」的 `name` + `image-path`——

1. 模板 `host/config-template/apps.json`（141 字节，无 detached；下次出包就不会再带这个坑）；
2. A(FROSTIX) / B(TC572) / C(PC-20260803HECV) 三台已装机的 `config\apps.json`（A/B 走 host 本地 token API `POST /api/apps` 写入并自动重载内存应用表，C 直接改文件+重启 SunshineService）。

不做保活替代：实测串流期间 `powercfg /requests` 里 `DISPLAY` 已由 `sunshine.exe` 自己持有，弹窗保活本就多余。

**验收证据（C 机被控端，A 机客户端，两次真机流）**：09:30:51 与 09:32:05 两场，日志只有 `Executing [Desktop]`，`Spawning [` 出现 0 次、`Unable to find executable` 出现 0 次；两场期间 `cmd` 空壳进程数恒为 0；画面正常（`New streaming session started` / `CLIENT CONNECTED` / `First video packet sent: frame 1` / 1920x1080@60）。改前对照见 B 机 2026-12-13 00:25:20 段（`Spawning [cmd]` → `Unable to find executable [/c]` → `Couldn't spawn [/c]: System: Invalid argument` → …）。

## 后续版本候选 · 客户端自适应刷新（VRR）——判定日期 2026-12-13，v0.3 不做

状态：v0.3 不做，列入后续版本候选，不占 v0.3 卡号。
判定日期：2026-12-13。前置实验已完成，探针在仓库外 D:\sml-probe\vrr\（不打包、不进 installer）。

一、为什么值得做（只有这一条真实收益）
144fps 输出到 180Hz 面板时是 5:4 的重复模式：实测 180.20Hz / 144fps ≈ 1.2515，
即每 4 帧占 5 个扫描周期，每秒约 36 帧被重复显示一次，肉眼表现为周期性一顿。
开启自适应后比值 1.0015，一帧一拍。
注意：60 / 90 / 180 是 180 的整除档，本身不抖；这个功能只对非整除帧率与帧率漂移有意义。

二、实测结论（A 机 RTX 4060 Laptop + 内置 180Hz 屏，数字为 WaitForVBlank 计数，非手感）
- 窗口化 / 全屏尺寸窗口 / FLIP_DISCARD 小窗 / 加 ALLOW_TEARING 小窗：全部无效，面板锁在 180Hz
- 无边框全屏 flip（**不调 SetFullscreenState**）：面板跟随 —— 60fps→60.17Hz、144fps→144.20Hz，
  而系统记录的显示模式始终是 180Hz，说明是扫描节奏在跟，不是切换显示模式
- 同上但叠加一个 800×40 置顶小条：立刻打回 179/180Hz（浮层一参与合成即失效）
- 独占全屏：同样可行，但浮层根本压不上去
- 30fps 时面板停在 90.37Hz ≈ 3×30，说明该面板自适应下限约 60Hz

三、关键技术判据（写实现卡时必须带上，否则会重复踩坑）
- 触发条件不是「独占全屏」，而是「一个铺满输出的单个 flip 面 + 没有第二个窗口参与合成」
- **不能拿「帧率 = 刷新率」当验收判据**：30fps 预期落在 90Hz 附近，这是预期不是 bug
- 验收必须用 WaitForVBlank / DwmFlush 计数的实测刷新率比值（接近 1.00），不许用「手感流畅」判定
  （注：用 Present 前后时间差无效，实测 Present 内耗时只有 0.2–0.6ms，根本不阻塞）

四、实现代价（三条都要付，缺一条就做不成）
1. 改呈现层：视频交换链必须接管整屏，不能再是 1280×720 窗口 + Electron 另画浮层
2. 放弃「浮层叠在画面上」：功能栏 / 0.3-15 超发提示条 / 悬浮球，要么合并进同一个交换链，
   要么 VRR 期间不可见
3. 只有全屏用户有计划，窗口化模式完全得不到

五、做之前必须先解决的产品冲突
0.3-15 的超发提示条与顶部功能栏都是全屏下的浮层，与 VRR 互斥。
候选解法（未定）：把提示画进同一交换链 / 全屏期间改为不可见但退全屏立即补显示（现有行为）/
改为边框闪动或声音提示。
这一条不解决，做了也只是一个「开了就没提示」的开关。

六、红线（与现有产品约束一致）
- 绝不允许用 VRR 去自动改帧率，那会直接撞「绝不自动调」。
- 不许为了保住这个开关而保留一个只写配置、不生效的实现。

七、证据位置
docs/0.3-04-vrr-probe-evidence/（17 组原始输出 + 6 组早期数据）
docs/0.3-04-VRR开关判定与删除.md（删假开关的那次判定）