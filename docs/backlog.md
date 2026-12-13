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

**影响**：主机侧用户点不了「允许配对」、看不到管理页，等于装了个半成品；配对只能走 `/api/pin`（见 `docs/配对自动化.md`）。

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
