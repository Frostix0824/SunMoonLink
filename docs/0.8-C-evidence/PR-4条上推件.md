# 0.8-C 上推件 PR 文案（4 节）

本文件只整理 4 条上推件的 PR 文案与自证信息，**本卡没有向 GitHub 上游提交 PR、没有推送 upstream、没有改动上游仓库任何状态**。

基线：`upstream/master` = `43f2f41c`。临时自证分支 `tmp/upstream-push-proof` 从该基线拉出，4 条各自独立成提交，整条链本机编译通过后已删除（未推远端）。

| 顺序 | 提交（临时分支） | 来源 | 类型 |
| --- | --- | --- | --- |
| 1 | `618f1447` | `fbc1fea92d5ddfb059cdafd18f1d314344136bb2` | 原样 cherry-pick（无冲突） |
| 2 | `820cbfee` | `f576570037cdab0b4755eac6b96e03a451a9bf55` | 原样 cherry-pick（无冲突） |
| 3 | `ad257e82` | `1a7f07f37a168a216e78a8f02268d9da1c85bcda` | 原样 cherry-pick（无冲突） |
| 4 | `11fd9e05` | `ea6c47c55499db0ce46ad9ba36976353a7252e52` | 手工拆/适配（非原样 cherry-pick） |

对应 patch 文件在 `patches/`：
- `patches/0.8-push-0.3-48-session-binding.patch`
- `patches/0.8-push-0.7-B1-displays-current-mode.patch`
- `patches/0.8-push-0.3-final-minimum-frame-time-log.patch`
- `patches/0.8-push-0.4-49.patch`

---

## 1. 0.4-49：还原判据区分设备消失与用户改走，设后回读确认

### 标题

音频默认设备还原：区分「设备暂时不可用」与「用户主动改走」，SetDefaultEndpoint 后回读确认

### 问题

上游 `#1530` 的默认设备还原逻辑里，`restore_locked()` 看到某个角色的当前默认设备不再是本程序指定的 sink，就直接当成「用户自己改走了」而放弃还原。实际有三种情况会被误判：

- 原始设备暂时消失/被禁用（例如显示器关了、HDMI 音频拔了）：当前默认设备是 Windows 自动切走的，不是用户改走；如果此时放弃，原设备回来后也不会再还原。
- 原始端点处于禁用状态时，`SetDefaultEndpoint()` 仍可能返回 `S_OK`，但默认设备并不会真的改过去；旧逻辑只看返回值，会误以为还原成功。
- 多角色共用一个原始设备时，逐个设置成功但整体并没有全部落位。

### 做法

只改 `src/platform/windows/audio.cpp`：

- 新增三个私有 helper：`endpoint_state()`（取端点原始 `DEVICE_STATE_*` 状态）、`endpoint_active()`（只有精确等于 `DEVICE_STATE_ACTIVE` 才算可用；禁用端点的 `0x10000001` 不算）、`endpoint_state_text()`（日志用的状态文本）。
- `restore_locked()` 增加 `assigned_sink_active` / `original_active` / `user_moved_any`：
  - 只有「我们自己的 sink、当前默认设备、原始设备三者都 active」时，才把当前设备不在 sink 上判为用户改走并保留不动；
  - 其他情况（原始设备非 active、sink 已消失 Windows 自动迁移、默认设备暂时读不到）都按状态过渡处理，继续等待后续设备事件；
  - 原始设备非 active 时不调用 `SetDefaultEndpoint()`；
  - `SetDefaultEndpoint()` 返回成功后重新读取默认设备确认真的回到原始设备，回读不一致不算还原成功；
  - 末尾在所有角色同源且无人改走时，再用已有的 `all_default_roles_match()` 做一次整体复核。

**上游适配说明（为什么不能原样 cherry-pick）**：原提交 `ea6c47c5` 依赖 fork 0.4-48（`136beb6a`）带入的日志脚手架（`failure_reason`、`failed_any`、`endpoint_display_name`）。本适配版选择删掉这些依赖：

- 去掉 `failure_reason` / `failed_any` 相关赋值和末尾汇总日志；回读不一致时保留一条不带 `failure_reason` 的 warning（仅 `!retry` 时打印）。
- 不引入 `endpoint_display_name()`，日志里的设备 id 退回用文件内已有的 `to_utf8()` 打印原始 device id。
- 三个 helper 插入 upstream `audio.cpp` 的 `private:` 段、`restore_locked()` 注释之前。
- 判据与回读逻辑本身未改。

**与上游 #1530 的关系**：上游 `upstream/master`（`43f2f41c`）已经包含 `#1530`（`49a18e19`），`restore_pending`、`waiting_for_device`、`assigned_sink_device_id`、`original_default_device_roles`、`default_device_id_for_role()`、`all_default_roles_match()`、`log_set_default_endpoint_failure()`、`util::hex`、`device_enum` 都是上游本来就有的，本提交不重复带 #1530，也不恢复 fork 0.4-48 的日志脚手架，只修正 #1530 还原判据的上述缺陷。

**与 06f 三条自愈补丁的关系**：无依赖。本提交不包含、也不依赖 `7d7b6c46`（06f）的 `mic_wasapi_t::rebuild` / `verify_real_samples` / `teardown_client` / `open_client`、采集失败退避重试、`last_data_at` 健康检查，也不包含 06h 插桩或 06i 空闲/卡死判定。只涉及 `audio_control_t` 的默认设备还原路径。

### 兼容性

- 只改 `src/platform/windows/audio.cpp`，不改配置键、不改对外接口、不改 HTTP 路由。
- 未改动上游 `#1530` 的公开行为：用户真的把默认设备改到另一台可用设备时仍然不还原；区别只在把「设备暂时不可用/状态过渡」从「用户改走」里拆出来。
- 需要 Windows 的 Core Audio 端点状态枚举（文件内原有 `device_enum` 已具备），无新增依赖。
- 新行为依赖设备事件回调再次触发 `restore_locked()`，沿用 #1530 现有机制。

### 风险

- 改变了还原判定口径：如果用户改到的目标设备刚好处于非 active 状态，会被当作状态过渡继续等待，而不是立刻认定为用户改走；需真机覆盖「设备消失」「用户改走」「原始端点被禁用」「读回不一致」四类场景。
- 日志里设备 id 为原始 device id，不如 friendly name 易读。
- 上游 `audio.cpp` 若后续对 #1530 继续演进，需要小幅 rebase。

---

## 2. 0.3-48：会话切换不再误重启

### 标题

Windows console 会话切换：新会话里没有用户时不重启采集

### 问题

`tsdiscon` / `tscon`、锁屏、RDP 连上又断开时，Windows 会把控制台会话号挪到一条新的空会话上（里面没有登录用户）。旧逻辑按 `targets.capture != current_capture` 直接重启采集核心，结果丢画面、清掉编码器探测与已 arm 的显示状态，却在新会话里采不到任何东西。

### 做法

只改 `src/config_session_binding.h` 的 `evaluate()`：新增 `target_has_user = !query_failed && interactive_session != invalid_session_id && targets.capture == interactive_session`；`capture_changed` 追加 `&& target_has_user`。新会话确实有人才换采集会话，没人就原地不动等人回来。

### 兼容性

- 只改单文件头文件，不改配置键、协议和 HTTP 路由。
- 真换到有用户的会话行为不变；`automatic` 模式不变；单会话本机桌面不受影响。
- 在 `upstream/master` 上无冲突 cherry-pick。

### 风险

- 「切到无用户会话」从“重启并采空会话”变为“原地等待”，如果上游原本预期自动跟随到无用户会话，需要评审确认。
- 依赖 `select_sessions()` 返回的 `capture` 与 `interactive_session` 语义，若上游改动会话选择算法需同步检查。

---

## 3. 0.7-B1：`/displays` 每屏补 `current_mode`

### 标题

`/displays` 响应每块屏新增当前显示模式 `current_mode`（width / height / refresh_hz）

### 问题

`/displays` 原来只给出设备列表、主屏标记与支持的显示模式，不告诉调用方每块屏当前实际分辨率/刷新率。客户端或面板要做「跟随被控端当前屏幕模式」时，只能猜支持列表第一条或另找私有接口。

### 做法

改 `src/nvhttp/display_scale.cpp` 和 `src/nvhttp/display_control.cpp`：

- 新增 `current_modes_by_device()`：对 active/primary 设备调用官方 `display_device::get_current_display_modes()`；整批失败时逐台重试，单台失败只影响该台。
- 新增 `current_mode_field()`：把模式转成 `{ "width", "height", "refresh_hz" }`，`refresh_hz` 取整数 Hz（与 `/serverinfo FsDisplayModes` 同一口径）；不可读或非 active 设备返回 `nullptr`。
- `/displays` 每屏响应追加 `current_mode` 字段；`display_control.cpp` 的不支持字段兜底列表也补上 `"current_mode": nullptr`。

### 兼容性

- 纯增量字段，不改原有字段含义。
- `current_mode` 不可读时为 `null`，不猜默认值。
- 依赖上游已有的 `display_device::get_current_display_modes()`，无新增依赖。
- 在 `upstream/master` 上无冲突 cherry-pick。

### 风险

- `/displays` 响应 schema 多一个字段，上游 API 契约需评审（老调用方忽略未知字段则无影响）。
- 整批读取失败时会逐台再查，最坏 N+1 次调用。
- `refresh_hz` 为整数 Hz，小数刷新率会丢失小数部分（与现有 `FsDisplayModes` 口径一致）。

---

## 4. 0.3-收尾 B：Minimum frame time 日志自解释

### 标题

Minimum frame time 日志补充 1x / 2x 帧周期换算说明（纯日志文案）

### 问题

日志只打印 `Minimum frame time set to Xms, based on ...`，读日志的人还要自己心算 X 对应多少帧周期、为什么是 1 倍或 2 倍，排障时容易误判。

### 做法

只改 `src/video.cpp` 两行 `BOOST_LOG(info)`：在 `minimum_fps_target > 0` 分支补 `= 1 x (1000/minimum_fps_target) ms frame period`，在 client-requested framerate 分支补 `= 2 x (1000/max(framerate,1)) ms frame period`。`minimum_frame_time_for_vrr()` 的计算与调度一行未动。

### 兼容性

- 纯日志文案变化，无行为、无接口、无配置变化。
- 在 `upstream/master` 上无冲突 cherry-pick。

### 风险

- 仅改日志文本；若有脚本或文档按旧整句 grep 日志，需要同步更新匹配规则。
- 无运行时风险。
