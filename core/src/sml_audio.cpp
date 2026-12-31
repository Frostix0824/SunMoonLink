#include "sml_audio.h"
#include "sml_audio_policy.h"

#include <winsock2.h>
#include <windows.h>

#include <audioclient.h>
#include <mmdeviceapi.h>

// PKEY_Device_FriendlyName 的本地定义：不引 functiondiscoverykeys_devpkey.h，
// 那个头要靠 INITGUID 展开 DEFINE_PROPERTYKEY，容易和别的 TU 打架。
static const PROPERTYKEY kFriendlyName = {
    {0xa45c254e, 0xdf1c, 0x4efd, {0x80, 0x20, 0x67, 0xd1, 0x46, 0xa8, 0x50, 0xe0}}, 14};

#include "Limelight.h"

#include <atomic>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <thread>
#include <vector>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/channel_layout.h>
#include <libavutil/samplefmt.h>
#include <libswresample/swresample.h>
}

// 0.3-06s 第 0 步：库里的丢包注入钩子（定义在 vendor RtpAudioQueue.c，C 链接）。
// 必须放在匿名 namespace 之外，否则会变成内部链接的「已声明未定义」。
extern "C" {
extern bool (*LiAudioLossInjectHook)(uint16_t seq);
}

namespace {

// 输出固定 48 kHz / 16 bit / 2ch，和主机侧 Opus 的采样率一致，不需要重采样。
constexpr int kOutRate = 48000;
constexpr int kOutChannels = 2;

// 抖动缓冲口径（写进 docs/0.3-06-音频通路.md）：
//   - 环形缓冲上限 200 ms：库内队列本身能排到 30 包（5 ms 一包 ≈ 150 ms），
//     这里留出同样量级的余量，避免库突然一次冲进来就丢帧。
//   - 起播阈值 60 ms：低于此值先用静音把声卡喂住，等够再放。卡顿宁可多等一次，
//     不跳帧、不加速播放。
constexpr int kRingCapMs = 200;
constexpr int kPrebufferMs = 60;
constexpr int kRingCapFrames = kOutRate * kRingCapMs / 1000;
constexpr int kPrebufferFrames = kOutRate * kPrebufferMs / 1000;

// 0.3-06b 水位收敛（A3）：目标 60–140 ms，高水位 150 ms 触发渐进削峰；
// 每秒最多削 1 ms 采样（48 samples @48k），只削一点点，禁止一次丢一大段。
constexpr int kHighWaterMs = 150;
constexpr int kTrimTargetMs = 140;  // 触发后往回削到目标带上沿，否则会一直贴在 150 上方
constexpr int kLowWaterMs = 50;  // 低水位沿用现有 prefill 机制（60 ms），这里只做口径说明
constexpr int kTrimSamplesPerSec = kOutRate / 1000;  // 48
constexpr int kTrimBurstCap = kOutRate / 100;        // 单次最多削 10 ms，防止一阵猛削
// 0.3-06m（第三版，口径已改）：接缝数 = 咔声数。
// 「拆成多次小削」是错误方向——T1d13 实测 7 次 10 ms 小削 + 4 ms 淡化，
// 在 60.84 s 留下 7 道相位台阶（相邻样本跳变最大 0.146，宽带能量高出本底 50 dB）。
// 正解：同一窗里一次削够，单次削量仍 ≤20 ms（130 ms 大砍的教训不能丢），
// 超过 20 ms 的部分按 20 ms 分批，但淡化长度按「总削量」算，各批淡化首尾相接 = 一道接缝。
constexpr int kTrimStepMs = 20;
// 大误差口径：水位偏离目标超过这个量，不许再靠变频硬追（会把音高整体拉偏几千 ppm），
// 改用「丢一段 / 插一段 + 淡化」把水位搬回来。
constexpr double kBigErrMs = 30.0;
// 0.3-06m 裁定 1：起播爬坡期（首声之后 3 s 内，或水位比目标低 30 ms 以上）禁止插段。
constexpr long long kWarmupNoInsertMs = 3000;
constexpr int kWarmupRingMarginMs = 30;
// 0.3-06c C1：削采样不许裸删中间一段（那是自己制造爆音的元凶）。削的时候拿
// 「本来接着该放的那段」和「削完之后真正接着放的那段」做等功率交叉淡化。
// 0.3-06m（第三版）：淡化时长统一规则 fade = clamp(量/8, 4, 12) ms，trim 与 splice 共用。
constexpr int kTrimFadeMs = 4;
constexpr int kTrimFadeFrames = kOutRate * kTrimFadeMs / 1000;
constexpr int kFadeMinMs = 4;
constexpr int kFadeMaxMs = 12;
constexpr int kFadeMinFrames = kOutRate * kFadeMinMs / 1000;
constexpr int kFadeMaxFrames = kOutRate * kFadeMaxMs / 1000;

// fade = clamp(量/8, 4, 12) ms。削/插得越多，相位变化越要摊得更开。
// 决策本身抽在 sml_audio_policy.h 里（纯函数），离线单测直接喂它，产品里不留人为饥饿开关。
inline int FadeFramesForFrames(long long amountFrames) {
    return smlpolicy::FadeFramesForAmount(amountFrames, kFadeMinFrames, kFadeMaxFrames);
}
// 0.3-06m：欠载补静音前后的接缝淡化。原来音频尾巴直接硬切到 0、恢复时又硬起，
// 每次都是 4–6 倍自然斜率的台阶 —— 30 dB 的宽带能量，连续几次就是"滋啦"。
constexpr int kSeamFadeFrames = kOutRate * kTrimFadeMs / 1000;

// 解码停摆判定（A1）：连续失败累计 ≥2 s 按 stall 处理。
constexpr long long kStallWindowMs = 2000;

// 0.3-06e E2 → 0.3-06u 修法①：兜底切换从「失败第 N 次」改成「缺失时长」。
// 为什么不能按次数：次数跟真实缺口长度无关（一包 5 ms 时 6 次才 30 ms），
// 更糟的是解码器被推成终态后次数会一路涨到几百，把 25 ms 的缺口写成 2 s 静音（06uD3 实证）。
// 现在的分级（06u 卡 §一①定2，06uD7 定稿）：
//   缺失 ≤ kRepeatMaxMs → 重复上一帧（同一帧连续出现的时长也被这一条卡住）；
//   缺失 > kRepeatMaxMs → 渐变静音（≤kFadeMs 淡出，斜坡跑在上一帧上 → 静音 → 真声回来时淡入）。
// **硬规定不变：同一帧不许无限重复**（无限重复 = 周期性音染，06s 例 2 同款）。
constexpr long long kRepeatMaxMs = 50;  // T_repeat 定稿值（06uD6 E/F 实测：50 ms 不可听、100 ms 可听；按最坏情况取，不回填）
// 0.3-06u 06uD9：复制帧硬上限（枫思裁定，收口前必落的一条）。
// 现有门槛只按"缺失时长 ≤ T_repeat"放行，一个 20 ms 的洞会被复制成 50 ms 的同一帧循环
// （5 ms 周期 → 200 Hz 线谱，就是"嗡嗡/卡死"）。这里再叠两条与 T_repeat 无关的硬限：
//   ① 连续纯复制不超过 kRepeatMaxCopies 次；② 缺失时长不超过 kRepeatHardMs 毫秒。
// 任一条触顶即转入渐变静音（斜坡仍跑在真实内容上，防"咔"）。只收紧，不放宽。
//
// 0.3-06u 06uD10 口径钉子（枫思 2026-12-19 裁定）：凡上限/阈值/判据**一律写毫秒或样本，禁止写"帧"**。
// "帧"在本项目至少三个含义（协议包 5 ms / 一次解码输出块 20 ms / 样本帧 1 样本×声道），
// 混用会把 10 ms 的限写成 20 ms。本条的真实量级：纯复制 2 次 × 5 ms = 10 ms，
// 连同淡出占位，单次残留实测 ≤20 ms（960 样本 @48k，等于一次解码输出块）。
// 0.3-06u 06uD10（定性，枫思 2026-12-19）：**这两个常量在当前架构下永不触发，属保险，不是生效的修法。**
// 事实链：兜底只在"包判定为丢(len<=0)"或"解码失败"时调用；而判死本身要先等 a≈38–42 ms（等下一块到达）。
// 于是首个兜底调用时 missing 恒 ≥40 ms，早已越过 kRepeatHardMs，第一次判断即不放行（R31：ARPT n=0、maxall=0）。
// 它的价值只在"未来把 a 压到 20 ms 以下之后"——那时首个兜底可能落在 10–20 ms，这一层闸门才真正生效。
// 附带口径：`heldf` 从此只有一个含义 = 淡出占位（斜坡期写上一帧），不再解释为"复制"，也不进验收。
constexpr int kRepeatMaxCopies = 2;                       // = 2 × 5 ms = 10 ms 纯复制（当前不触发）
constexpr long long kRepeatHardMs = 20;                   // 单次残留总长上限（含淡出占位）
constexpr long long kRepeatHardSamples = kOutRate * kRepeatHardMs / 1000;  // 960 样本 @48k
// 0.3-06u 06uD6：T_repeat 允许在私有诊断构建里用 SML_AUDIO_REPEAT_MS 临时抬高，
// 目的是测"重复这条路的听感上界"（E/F 两档），不是把默认值改掉。
// 发布构建读不到这个开关（编译期剔除），常量仍以 kRepeatMaxMs 为准。
long long g_repeatMaxMs = kRepeatMaxMs;
// 0.3-06u 06uD7：true = 旧行为（淡出斜坡落在数字零上，等于没淡出），只用于 G vs C 对比。
bool g_fadeOnSilence = false;
// 0.3-06u 口径裁定（2026-12-19）：补静音分块补，块间重新评估真音频是否已恢复。
// 200 ms 只是"一次调用最多补多少"的上限，不是"一次填满多少"的目标值 —— 不许把 200 用成填满常量。
constexpr int kFillChunkMs = 20;        // 单块 20 ms（4 个 5 ms 帧）
constexpr long long kFillCapMs = 200;   // 单次调用上限（分块累加到此为止，下一包再评估）
constexpr int kFadeMs = 20;                              // 淡出/淡入 20 ms（06uD7 由 25 收到 20）
constexpr int kFadeFrames = kOutRate * kFadeMs / 1000;  // 960 samples @48k
// 0.3-06u 06uD7b（枫思裁定）：渐变静音听感上并不比硬切好（G ≈ C），"断"救不回来，
// 淡出只保留防"咔"的作用。最后一条可试路径是 G'：静音段不写数字零，改填 -60 dBFS 级舒适噪声，
// 淡出淡入与 G 完全一致。仅私有诊断构建可开（SML_AUDIO_CN_DBFS），发布构建恒为数字零。
bool g_cnOn = false;
double g_cnAmp = 0.0;        // 底噪峰值幅度（int16 计数）
// 实测校准（06uD7b R18）：按 32768*10^(dB/20) 直算时，设定 -60 dBFS 实测只有 -71.7 dBFS
//（白噪 RMS 实测 8.5，预期 18.9，差 ≈11.7 dB；原因未查清，暂按常数补偿，别当理论值用）。
constexpr double kCnCal = 3.85;
unsigned g_cnState = 0x9E3779B9u;

// 0.3-06e E3：自适应抖动缓冲。和 A3 的漂移 trim 是两个口径，不许混：
//   trim 削的是「长期漂移累积的水位」，jbuf 吸的是「链路抖动造成的包空窗」。
// 干净时 60 ms；出现 plc / lost>0 / 欠载 → 每 200 ms 最多 +5 ms，上限 kRingCapMs(200)；
// 连续 10 s 干净 → 每 10 s 回落 5 ms，回到 60 ms 停。
constexpr int kJbufMinMs = kPrebufferMs;
constexpr int kJbufMaxMs = kRingCapMs;
constexpr int kJbufStepMs = 5;
constexpr long long kJbufRiseIntervalMs = 200;
constexpr long long kJbufQuietMs = 10000;
constexpr long long kJbufDecayIntervalMs = 10000;

// 这些参数不许靠调大 kRingCapMs / kPrebufferMs 来吸收漂移（0.3-06b 禁止项）。

// 0.3-06g G2（方案 A）：输出端自适应重采样，把「入环速率 ≠ 声卡消费速率」这个连续量
// 交给重采样比例吸收，不再靠周期性削帧/清环去顶。
//   r = 1 + kp×Δ + ki×∫Δ（Δ = 当前水位 − 目标水位，单位 ms），限幅 ±10000 ppm，100 ms 更新一次；
//   比例差异用 swr_set_compensation 压成「每 100 ms 多/少几个采样」，
//   swr 上下文跨回调保留（不许每回调重建，否则每次都有接缝）。
constexpr int kWaterTargetMs = 110;                 // 闭环目标水位
constexpr double kResampKp = 80.0;                  // ppm / ms
constexpr double kResampKi = 4.0;                 // ppm / (ms·s)
constexpr double kResampMaxPpm = 1500.0;             // 限幅 ±0.15%：只做慢速小幅修正
constexpr long long kResampUpdateMs = 100;          // 闭环更新周期
constexpr int kResampWindowFrames = kOutRate / 10;  // 补偿距离 100 ms
constexpr int kStageKeepFrames = kOutRate / 100;    // 输出暂存保留 10 ms，吸收整帧误差
constexpr double kResampErrEma = 0.15;
constexpr int kStageCapFrames = kOutRate / 5;       // 暂存上限 200 ms

std::mutex g_ringMtx;
std::vector<int16_t> g_ring;  // 交织立体声
size_t g_ringHead = 0;        // 帧下标（不是样本下标）
size_t g_ringCount = 0;

AVCodecContext* g_dec = nullptr;
int g_frameSamples = 240;  // opusConfig->samplesPerFrame，默认 5 ms @48k

std::vector<int16_t> g_lastPcm;  // PLC 兜底：重复上一帧，不做花哨插值

std::atomic<bool> g_active{false};
std::atomic<bool> g_stop{false};
std::atomic<long long> g_bytes{0};
std::atomic<long long> g_plc{0};
std::atomic<long long> g_decFrames{0};
std::atomic<long long> g_drops{0};
std::atomic<long long> g_realigns{0};
std::atomic<long long> g_stall{0};
std::atomic<long long> g_reopen{0};
std::atomic<long long> g_trimMs{0};

// 0.3-06l-b 观测：trim 只有次数没有削量，无法证伪「一次砍整段」。
// 本窗累计削量 / 单次最大削量 / 削前 ring 水位（毫秒），窗口汇出后清零。
std::atomic<long long> g_winTrimMs{0};
std::atomic<long long> g_winRimaxMs{0};
std::atomic<int> g_winRingBeforeMax{-1};
std::atomic<long long> g_trimEvents{0};  // trim 事件总数（拿「次数」口径对账用）

// 0.3-06m：输出流相位跳变（听感上的「咔嗒」）检测。
// 判据：相邻两个输出样本的跳变量超过「本底斜率」的若干倍（并超过绝对门限）。
// 这样「trim=0 却听到咔嗒」也能被记下来，并且能反查是哪一路（削段接缝 / 丢插段 / 重采样相位跳）。
std::atomic<long long> g_phaseJumps{0};
std::atomic<long long> g_winPhaseJumps{0};
std::atomic<long long> g_pjMax{0};      // 最大跳变幅度（千分之一满量程）
std::atomic<long long> g_winPjMax{0};
std::atomic<long long> g_inserts{0};    // 插段次数（大误差向上修正）
// 起播爬坡期被拦下的插段次数（裁定 1）。只统计不改变行为之外的东西：
// 这个数 >0 就说明「本该插但没插」，用来证明预填充/变频扛住了起播爬坡。
std::atomic<long long> g_insertBlocked{0};
std::atomic<long long> g_winInserts{0};

// 0.3-06b：解码健康度跟踪（只在解码线程里改）。
int g_failStreak = 0;          // 连续解码失败包数
long long g_failStartMs = 0;   // 这一串失败的起点（0 = 没在失败）
int g_heldStreak = 0;          // 连续兜底次数（只用于打点/日志，不再作为切换条件）
int g_repeatFrames = 0;        // 0.3-06u 06uD9：本次缺失里"纯复制"已用掉的次数（真声回来后清零）
// 0.3-06u 06uD10（只记账，不改行为）：复制 episode 的长度分布。
//   为什么需要：heldf 只有一个窗口累计值（1920 → 960 样本），分不清是"次数减半"还是"每次变短"；
//   而判据是「单次残留 ≤20 ms」，只能按单次判，窗口累计降一半不代表任何一次变短。
//   单位一律样本/毫秒。一次 episode = 从"开始纯复制"到"真声回来"之间连续复制的总样本数。
long long g_repEpSamples = 0;             // 当前 episode 已纯复制的样本数（真声回来时结算并清零）
std::atomic<long long> g_repMaxMsAll{0};  // 全程单次最长（ms），跨窗保留
std::mutex g_repMtx;
std::vector<long long> g_winRepMs;        // 本窗每次 episode 的长度（ms），出窗即清
// 0.3-06u 修法①：兜底分级只认「缺失时长」，唯一基准是上一帧真实音频落环的时刻。
// **以"包到达与否"为时钟的判据一律作废**（2026-12-19 口径裁定），所以这里不留包时钟。
long long g_lastGoodMs = 0;    // 上一帧真实音频写入环形缓冲的时刻（0 = 本轮还没出过声）
long long g_fillFrames = 0;    // 本轮缺口已经补进去的静音帧数（按实际缺失长度补足，防重复补）
long long g_gapRealMaxAll = 0;  // 全程最长"真音频空档"（ms），T_repeat 分档用
long long g_winGapRealMax = 0;  // 本窗最长空档（ms），AGAP 行用
long long g_atimeHoleSeen = 0;  // 0.3-06u：ATIME 里 hole 要算「本窗新增」，不是开流以来的累计
// 0.3-06u 06uD8：缺口长度直方图 + 恢复延迟四段（只量不改，判据「≤50 ms 占比 ≥95%」的基线）
//   直方图按 10 ms 分桶，0..390 各自一桶，第 41 桶 = ≥400 ms；每窗清零。
//   四段定义（全部以「真帧到达时刻」为唯一时钟，见指标字典）：
//     a = 末个成功帧到达 → 首个失败包到达（FEC/重排等待，我们的"犹豫"在这）
//     b = 首个失败包 → PLC 启动（缺口首次超过 T_repeat，开始淡出补位）
//     c = PLC 启动 → 首个成功解码帧到达（补位持续多久）
//     d（推导）= a + b + c，与 gap_real 应一致（核对用）
constexpr int kRgapBins = 41;
long long g_winRgapHist[kRgapBins] = {0};
long long g_epLastGood = 0;   // 本轮最后一次真帧到达
long long g_epFirstFail = 0;  // 本轮首个失败包到达（0 = 没在失败）
long long g_epPlcStart = 0;   // 本轮 PLC 启动时刻
std::vector<long long> g_winEpA, g_winEpB, g_winEpC;  // 本窗各轮的四段耗时（ms）
long long g_winRgapLe50 = 0;                          // 本窗 gap ≤50 ms 的次数（判据①分子）
std::mutex g_epMtx;                                   // 保护上面四个窗口量（解码线程写、打印线程读）
std::atomic<long long> g_winFillHeld{0};    // 本窗"重复上一帧"补进去的帧数
std::atomic<long long> g_winFillSilent{0};  // 本窗"写静音"补进去的帧数
std::atomic<long long> g_eofCount{0};  // 硬验收②：AVERROR_EOF 出现次数，修后必须为 0
std::atomic<long long> g_eofFlush{0};  // 兜底②：遇 EOF 当场 flush + 重发一次的次数
// 0.3-06u 打点（仅 diagnostic 事件通道，不改行为）：
//   g_decFailSeq   本轮这一串失败里的第几个失败事件（1 起）
//   g_prevCalledDecode  上一个失败事件的 calledDecode，用于定位 1→0 翻转序号
//   g_pktSeq       全轮到达包序号（len>0 计数，含被注入丢掉的包）
long long g_decFailSeq = 0;
int g_prevCalledDecode = -1;
long long g_pktSeq = 0;
bool g_flushed = false;        // 本轮失败里是否已经 flush 过（flush 还救不回来就重建）
bool g_reopenPending = false;  // 刚重建过，等第一帧成功再打 "dec resumed"

// 0.3-06e E2：等功率淡出/淡入。g_outGain 是当前输出增益，用逐样本斜坡从给定值走到目标值，
// 斜坡长度 kFadeFrames（25 ms）。重复帧超过 6 次就淡到 0（静音），真包回来再淡回 1。
double g_outGain = 1.0;
double g_gainTarget = 1.0;
double g_gainStep = 0.0;
long long g_gainRemain = 0;
bool g_fadeActive = false;             // 处在「淡出到静音」状态
std::atomic<long long> g_fades{0};     // 累计淡出次数（E2 fade 口径）
std::atomic<bool> g_jbufReset{false};  // AudioInit 时让播放线程重置抖动缓冲

// 0.3-06e E3：自适应抖动缓冲目标（播放线程独占，AudioInit 前先写 60）。
int g_jbufTargetMs = kJbufMinMs;
int g_jbufPeakMs = kJbufMinMs;
std::atomic<long long> g_lastStressMs{0};  // 最近一次 plc / 丢包 / 欠载的时刻
long long g_lastRiseMs = 0;
long long g_lastDecayMs = 0;

// 重建用的原始 Opus 配置（音频初始化时记下，重建时只动解码器，不动 WASAPI）。
int g_cfgRate = 48000;
int g_cfgChannels = 2;

// A3 削峰预算（播放线程专用）：每秒 1 ms 采样，单次最多 10 ms。
// 0.3-06c：预算必须用小数累加。原来写 dt * 48 / 1000（long long 整数除法），
// 每次回调 dt≈10 ms 算出来是 0，预算永远攒不起来，trim 一直是 0 —— A3 等于没接上。
double g_trimBudget = 0.0;
long long g_trimLastMs = 0;
// C1 测试开关（只为取证，生产默认关）：
//   SML_AUDIO_TRIM_RAW=1   削的时候裸删（老的错误做法），用来 A/B 证明交叉淡化有效
//   SML_AUDIO_TRIM_TEST=1  压低高水位、加大削峰速率，逼 trim 高频触发，便于看爆音
bool g_trimRaw = false;
bool g_trimStress = false;
long long g_trimLogLastMs = 0;
int g_trimHighWaterMs = kHighWaterMs;
int g_trimTargetMs = kTrimTargetMs;
double g_trimRatePerSec = (double)kTrimSamplesPerSec;

// V2 故障注入：SML_AUDIO_STALL_TEST=1 时，音频跑满 20 s 后人为让 3 s 的包全部解码失败。
constexpr long long kStallTestStartMs = 20000;
constexpr long long kStallTestDurMs = 3000;
bool g_stallTest = false;
long long g_audioStartMs = 0;

// WASAPI
std::mutex g_devMtx;
std::wstring g_devName;

// 宽字符设备名转 UTF-8：直接 printf("%ls") 在中文设备名上会截断整行（连换行一起丢），
// 日志里就变成 "dev=" 后面接下一行。
std::string Narrow(const std::wstring& w) {
    if (w.empty()) return std::string("(未知)");
    int n = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return std::string("(未知)");
    std::string s((size_t)n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), s.data(), n, nullptr, nullptr);
    return s;
}
IAudioClient* g_client = nullptr;
IAudioRenderClient* g_render = nullptr;
HANDLE g_event = nullptr;
UINT32 g_bufferFrames = 0;
bool g_prefilling = true;
std::thread g_thread;
bool g_comInit = false;

// ASTAT 的窗口累加。计数用原子量（解码线程写、播放线程读），
// min/avg/max 这三个需要锁（采样频率 ~200 次/秒，锁开销可以忽略）。
std::atomic<long long> g_winBytes{0}, g_winPlc{0}, g_winDec{0}, g_winDrops{0}, g_winRealigns{0};
std::atomic<long long> g_winStall{0}, g_winReopen{0}, g_winTrim{0}, g_winFade{0};
std::mutex g_winMtx;
int g_winBufMin = -1, g_winBufMax = -1;
// H3（0.3-06f）：buf 峰值要能单独对上 kRingCapMs=200，所以把「环缓冲占用」和
// 「buf 总量（环 + 还没解码的包队列）」分开统计。原来的 250 ms 是两者之和，
// 不是环缓冲越界。ring 那一项才能拿来验上限。
int g_winRingMax = -1;
long long g_winBufSum = 0, g_winBufN = 0;
// 0.3-06g G1：漂移量化（只加计数，不改行为）。
//   in  = 进环的帧数（含顶满时被丢的），out = 真正写进声卡的帧数。
//   ppm = (in - out) / out × 1e6：正数=进得比出得快（环在涨），负数=出得比进得快（环在干）。
std::atomic<long long> g_winInFrames{0}, g_winOutFrames{0};
// 0.3-06g：包到达间隙的最大值。11 分钟那轮里，环在一窗内从 110 跳到 199、in 与 out 又基本相等，
// 说明音频不是在 5 ms 均匀到达，而是一段空、一段成簇。这个字段就是把「成簇」量出来：
// 本窗内相邻两次 RingPush 间隔 >200 ms 的最大值。它只统计，不改变任何行为。
std::atomic<long long> g_lastPushMs{0}, g_winPktGapMax{0};
// 0.3-06l L1 用：最近一次音频入环的绝对时刻，只在进程启动时为 0，不随 10s 统计窗清零。
// g_lastPushMs 是窗口内间隙统计用的，每窗会归零，不能拿来判"多久没包"。
static std::atomic<long long> g_lastPktMsEver{0};
// 0.3-06h H2：只报最大值不够用（最大值分不清「一次 700 ms」和「一堆 250 ms」），
// 所以本窗把每个包间隙都记下来，窗口结束时算 max / p95 / n>100ms。
// 200 包/s × 10 s ≈ 2000 个样本，数组留 4 倍余量；写方是库的回调线程，读方是统计打印。
static const int kGapHistMax = 8192;
int g_gapHist[kGapHistMax];
std::atomic<int> g_gapHistN{0};
std::atomic<long long> g_gapMax{0};
std::atomic<long long> g_gapN100{0};
// 0.3-06o 第 1 步：pgap >50 ms 直接计数（以前只有 p95 和 >100，>50 只能拿每窗 max 当下界）
std::atomic<long long> g_gapN50{0};
// 0.3-06o 第 1 步：trim 5 s 累计桶（固定 5 s 翻桶，不是滑动窗；口径写在 docs）
std::mutex g_trim5sMtx;
long long g_trim5sCur = 0, g_trim5sPeak = 0, g_trim5sStartMs = 0;
// 0.3-06o 第 1 步：最近一次真削掉的时刻，用来给 und 分因（削后 1 s 内欠载 = und_trim）
std::atomic<long long> g_lastTrimEventMs{0};
std::atomic<long long> g_winUndPgap{0}, g_winUndTrim{0};
// 0.3-06h H3：首包到达的墙钟时刻（epoch ms），用来和主机 AENC pkt=1 对齐。
std::atomic<long long> g_firstPktWall{0};
// 0.3-06k K0/K2：起播打点（相对 g_audioStartMs 的毫秒）与瞬态监测。
//   firstpkt = 第一个音频包进入 AudioPush 的时刻；firstout = 第一次真把非静音帧写进声卡的时刻。
//   rgap     = 渲染线程两次 GetBuffer 的间隔（>100 ms 单独计数），用来分清「渲染停顿」与「收包停顿」。
//   pdup     = 单次 AudioPush 内部耗时（解码+入环），大了说明收包线程被处理逻辑拖住。
std::atomic<long long> g_firstPktMs{-1}, g_firstOutMs{-1};
std::atomic<long long> g_devReadyMs{-1};
std::atomic<long long> g_lastRenderMs{0}, g_winRenderGapMax{0}, g_winRenderGapN100{0};
std::atomic<long long> g_winPushDurMax{0};
std::atomic<long long> g_inFrames{0}, g_outFrames{0};
// G4：被削掉、被丢掉的帧也要从「入」里扣掉，ppm 才是真漂移而不是「削了多少」。
std::atomic<long long> g_winTrimFrames{0}, g_trimFrames{0};
// 0.3-06g：渲染层取不满（补静音）的次数——断音的直接来源，必须看得见。
std::atomic<long long> g_underruns{0};
// 0.3-06g 证据：SML_AUDIO_DUMP=<path> 时把真正写进声卡的 PCM 原样落盘（s16 交织），
// 用来做客观统计（静音段、RMS），不影响生产行为。
FILE* g_dumpF = nullptr;
// G2 输出端重采样状态（全部由播放线程独占，AudioInit 里建、AudioCleanup 里释放）
SwrContext* g_swr = nullptr;
double g_resampPpm = 0.0;   // 当前比例偏移（ppm），进 ASTAT 的 resamp=
double g_resampInt = 0.0;   // 积分项（ms·s）
double g_resampErrEma = 0.0;  // 水位误差一阶平滑（压到达抖动）
long long g_resampLastMs = 0;
std::vector<int16_t> g_stage;  // 已转换、待写声卡的输出暂存（环形）
size_t g_stageHead = 0, g_stageCount = 0;
std::vector<int16_t> g_stageIn;   // 送给 swr 的输入暂存
std::vector<int16_t> g_stageOut;  // swr 吐出来的输出暂存
long long g_winStartMs = 0;
long long g_winPktLast = 0, g_winLostLast = 0;
// 0.3-06r：lost 计数器修订
//   lost     = 本窗「线上真丢、靠 FEC 补回」的包数（packetCountFecRecovered，包级）
//   lostblk  = 本窗「整块救不回来」的块数（老口径 packetCountFecFailed，块级，不是包数）
//   rcv      = 本窗真正推进解码器的数据包数（AudioPush 里 len>0 的次数），用于一致性断言
long long g_winLostBlkLast = 0;
std::atomic<long long> g_winRcv{0};
std::atomic<long long> g_winAudits{0};
std::atomic<long long> g_auditsTotal{0};

long long NowMs() {
    static const auto t0 = std::chrono::steady_clock::now();
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now() - t0).count();
}

// 0.3-06h H3：墙钟（epoch ms）。跟 NowMs 不同，这个是「和主机同一个时间轴」的量，
// 只用在首包对齐上：主机 AENC pkt=1 与本端首包到达各打一个墙钟，两者相减得到本会话的
// 时钟偏移（再扣掉 RTT/2）。窗口比较一律走这个偏移，不直接拿两台的墙钟当同一把尺。
long long WallMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::system_clock::now().time_since_epoch()).count();
}

// 构建标记：两条仪器启动行都用它。
// 判据是显式宏 SML_PRIVATE_DIAG（CMake: -DSML_PRIVATE_DIAG=ON），**不看 NDEBUG**。
// 原因（2026-12-19 裁定）：全部取证都跑 Debug 会与用户 Release 环境不一致，
// 而 Debug 的调度开销会污染音频时序（06o 已记过一次同类教训）。
// 所以：取证 = Release + 私有诊断宏；发布包不带该宏 → 注入/同步写盘在编译期剔除。
#ifdef SML_PRIVATE_DIAG
constexpr const char* kAEvBuild = "release-private";
constexpr bool kPrivateDiag = true;
#else
constexpr const char* kAEvBuild = "release";
constexpr bool kPrivateDiag = false;
#endif

// ═══ 0.3-06s 第 0 步：丢包注入（纯仪器，仅诊断构建）═════════════════════════
// SML_AUDIO_LOSS_INJECT = off                        默认，不注入
//                       = uniform:everyN:<N>         每 N 个 RTP 数据包丢 1 个（按序列号取模，确定性可复算）
//                       = uniform:rate:<pct>         固定丢包率（百分比，可带小数；按序列号哈希，确定性）
//                       = burst:<startMs>:<durMs>:<count>
//                                                    起流后 [startMs, startMs+durMs) 内丢 count 个数据包，
//                                                    用于复现「11 组挤在 1.05 s」的密集洞形态
//                       = burst:... , burst:...      （06uD6）一轮多档：逗号分隔，最多 4 段，
//                                                    每段独立计数；档间必须留 ≥10 s 干净间隔
// 注入点在库的 RTP 数据包入口（RtpaAddPacket），被丢的包与「网线上没了」完全等价：
// 不进 FEC 块、不计数，FEC 恢复 / 占位 / PLC / hole 逻辑统统照常走。
// release 构建一律拒绝（打印拒绝行，按 off 运行），与 sync 档同等待遇，不静默降级。
enum LossInjectMode { kInjOff = 0, kInjEveryN = 1, kInjRate = 2, kInjBurst = 3 };
LossInjectMode g_injMode = kInjOff;
const char* g_injParams = "off";
long long g_injEveryN = 0;      // everyN: 每 N 包丢 1
double g_injRatePct = 0.0;      // rate: 丢包百分比
long long g_injStartMs = 0, g_injDurMs = 0;   // burst 时间窗（相对 g_audioStartMs）——单段时保留的原字段
long long g_injBurstLeft = 0;   // burst 还要丢几个
// 0.3-06u 06uD6：一轮多档。每段独立窗/独立余量，互不影响；最多 kMaxBursts 段。
constexpr int kMaxBursts = 4;
struct LossBurstSpec { long long startMs; long long durMs; long long left; };
LossBurstSpec g_injBursts[kMaxBursts];
int g_injBurstN = 0;
std::atomic<long long> g_injDrops{0};   // 累计注入丢弃数（仅观测）
std::atomic<long long> g_winInjDrops{0};

const char* InjModeName() {
    switch (g_injMode) {
        case kInjEveryN: return "uniform";
        case kInjRate: return "uniform";
        case kInjBurst: return "burst";
        default: return "off";
    }
}

// 库回调（收包线程）：返回 true = 这个包当作没到。必须极轻，只做整数运算。
bool LossInjectDecide(uint16_t seq) {
#if !defined(SML_PRIVATE_DIAG)
    // 发布构建：注入逻辑在编译期剔除，不留可达路径（连开关解析也只是为了打拒绝行）。
    (void)seq;
    return false;
#else
    switch (g_injMode) {
        case kInjEveryN:
            if (g_injEveryN > 0 && (long long)(seq % (uint16_t)g_injEveryN) == 0) {
                g_injDrops.fetch_add(1);
                g_winInjDrops.fetch_add(1);
                return true;
            }
            return false;
        case kInjRate: {
            // 确定性哈希落在 [0,10000)，与 rate×100 比较；不用 rand，保证同序列可复算
            const uint32_t h = ((uint32_t)seq * 2654435761u) % 10000u;
            if ((double)h < g_injRatePct * 100.0) {
                g_injDrops.fetch_add(1);
                g_winInjDrops.fetch_add(1);
                return true;
            }
            return false;
        }
        case kInjBurst: {
            const long long since = NowMs() - g_audioStartMs;
            for (int i = 0; i < g_injBurstN; ++i) {
                LossBurstSpec& b = g_injBursts[i];
                if (b.left > 0 && since >= b.startMs && since < b.startMs + b.durMs) {
                    b.left--;
                    g_injDrops.fetch_add(1);
                    g_winInjDrops.fetch_add(1);
                    return true;
                }
            }
            return false;
        }
        default:
            return false;
    }
#endif  // SML_PRIVATE_DIAG
}

bool g_injInited = false;

void LossInjectInitOnce() {
    if (g_injInited) return;
    g_injInited = true;
    g_injMode = kInjOff;
    g_injParams = "off";
    const char* env = std::getenv("SML_AUDIO_LOSS_INJECT");
    if (env && env[0] && std::strncmp(env, "off", 3) != 0) {
        // uniform:everyN:<N> / uniform:rate:<pct>
        if (std::strncmp(env, "uniform:", 8) == 0) {
            const char* sub = env + 8;
            if (std::strncmp(sub, "everyN:", 7) == 0) {
                const long long n = std::atoll(sub + 7);
                if (n >= 2) {
                    g_injMode = kInjEveryN;
                    g_injEveryN = n;
                }
            } else if (std::strncmp(sub, "rate:", 5) == 0) {
                const double p = std::atof(sub + 5);
                if (p > 0.0 && p <= 100.0) {
                    g_injMode = kInjRate;
                    g_injRatePct = p;
                }
            }
        } else if (std::strncmp(env, "burst:", 6) == 0) {
            // 06uD6：逗号分隔多段（一轮多档），每段独立计数；识别不了就整串按 off 处理，避免半生效。
            int n = 0;
            const char* p = env;
            bool bad = false;
            while (p && *p && n < kMaxBursts) {
                long long s = 0, d = 0, c = 0;
                if (std::sscanf(p, "burst:%lld:%lld:%lld", &s, &d, &c) != 3 || d <= 0 || c <= 0) {
                    bad = true;
                    break;
                }
                g_injBursts[n].startMs = s;
                g_injBursts[n].durMs = d;
                g_injBursts[n].left = c;
                ++n;
                const char* comma = std::strchr(p, ',');
                if (!comma) break;
                p = comma + 1;
                while (*p == ' ') ++p;   // 允许逗号后空格
            }
            if (n > 0 && !bad) {
                g_injBurstN = n;
                g_injMode = kInjBurst;
                g_injStartMs = g_injBursts[0].startMs;   // 兼容单段读数
                g_injDurMs = g_injBursts[0].durMs;
                g_injBurstLeft = g_injBursts[0].left;
            }
        }
        g_injParams = env;
        if (g_injMode == kInjOff) {
            std::printf("AUDIO lossinject: 无法识别的 SML_AUDIO_LOSS_INJECT=\"%s\"，按 off 运行"
                        "（可选 uniform:everyN:N / uniform:rate:pct / burst:startMs:durMs:count）\n",
                        env);
        }
    }
#if !defined(SML_PRIVATE_DIAG)
    if (g_injMode != kInjOff) {
        std::printf("AUDIO lossinject: 发布构建已剔除丢包注入，请求被拒绝，按 off 运行\n");
        g_injMode = kInjOff;
        g_injParams = "off(rejected)";
    }
#else
    if (g_injMode != kInjOff) {
        LiAudioLossInjectHook = &LossInjectDecide;   // 只有私有诊断构建注册
    }
#endif
    std::printf("AUDIO lossinject mode=%s params=%s build=%s private=%s（off=不注入；注入仅在私有诊断构建可用）\n",
                InjModeName(), g_injParams, kAEvBuild, kPrivateDiag ? "on" : "off");
    if (g_injMode == kInjBurst) {
        for (int i = 0; i < g_injBurstN; ++i) {
            std::printf("AUDIO lossinject burst[%d] at=%lldms dur=%lldms count=%lld\n",
                        i, g_injBursts[i].startMs, g_injBursts[i].durMs, g_injBursts[i].left);
        }
    }
    std::fflush(stdout);
}

// 0.3-06u 06uD6：T_repeat（重复上一帧的上限）临时覆盖，只供测"重复到多久开始嗡"。
// 发布构建编译期剔除：读不到开关，g_repeatMaxMs 恒为 kRepeatMaxMs。
void RepeatMaxInitOnce() {
    g_repeatMaxMs = kRepeatMaxMs;
#if defined(SML_PRIVATE_DIAG)
    const char* env = std::getenv("SML_AUDIO_REPEAT_MS");
    if (env && env[0]) {
        const long long v = std::atoll(env);
        if (v >= 0 && v <= 1000) {
            g_repeatMaxMs = v;
        } else {
            std::printf("AUDIO T_repeat: SML_AUDIO_REPEAT_MS=%s 越界（允许 0..1000），按默认 %lld ms\n",
                        env, kRepeatMaxMs);
        }
    }
#else
    (void)0;
#endif
    std::printf("AUDIO T_repeat ms=%lld default=%lld private=%s（重复上一帧的上限；超过则淡出+补静音）\n",
                g_repeatMaxMs, kRepeatMaxMs, kPrivateDiag ? "on" : "off");
    // 0.3-06u 06uD7：渐变静音 vs 旧"斜坡落零"（G vs C 对比用，仅私有诊断构建）
    g_fadeOnSilence = false;
#if defined(SML_PRIVATE_DIAG)
    const char* fm = std::getenv("SML_AUDIO_FADE_MODE");
    if (fm && std::strncmp(fm, "hard", 4) == 0) g_fadeOnSilence = true;
#else
    const char* fm = nullptr;
#endif
    std::printf("AUDIO fade mode=%s ms=%d private=%s（grad=淡出走有声内容；hard=旧行为，斜坡落在静音上）\n",
                g_fadeOnSilence ? "hard" : "grad", kFadeMs, kPrivateDiag ? "on" : "off");
    // 0.3-06u 06uD7b：G'（舒适噪声）——静音段填 -60 dBFS 级底噪，仅私有诊断构建
    g_cnOn = false;
    g_cnAmp = 0.0;
#if defined(SML_PRIVATE_DIAG)
    const char* cn = std::getenv("SML_AUDIO_CN_DBFS");
    if (cn && cn[0]) {
        const long long db = std::atoll(cn);
        if (db >= -90 && db <= -30) {                  // -30 以上会变成能听见的"嘶"，拒绝
            g_cnOn = true;
            g_cnAmp = 32768.0 * std::pow(10.0, (double)db / 20.0) * kCnCal;
        } else {
            std::printf("AUDIO fill: SML_AUDIO_CN_DBFS=%s 越界（允许 -90..-30），按数字零\n", cn);
        }
    }
#endif
    std::printf("AUDIO fill=%s cn_dbfs=%.0f dbfs_amp=%.1f private=%s（off=数字零；cn=舒适噪声）\n",
                g_cnOn ? "cn" : "off", g_cnOn ? 20.0 * std::log10(g_cnAmp / 32768.0) : -999.0,
                g_cnAmp, kPrivateDiag ? "on" : "off");
    std::fflush(stdout);
}

// ═══ 0.3-06o 第 1 步：日志写盘方式三档（本轮唯一变量）→ 0.3-06p 收敛为默认 off ══════
// SML_AWRITE_MODE = off    默认档：事件只在内存累加（wtag/trim/hole 等计数照旧），
//                          热路径既不格式化也不落盘，AWRITE/AUDIO 事件行一条都不出
//                 = async  诊断档：热路径只把定长结构塞进内存队列（短锁、无 snprintf、无 I/O），
//                          独立线程格式化并落盘，字段与 off 档完全相同；仅诊断构建允许
//                 = sync   历史档：每次事件 printf + fflush（06o 档 A 原行为，仅用于复现历史）
//                          仅诊断构建允许；release 构建请求 sync 会被拒绝并落回 off（打印拒绝行）
// 兼容：silent 作为 off 的别名保留（06o 档 B 的取证脚本可直接复用）。
// 覆盖范围：所有「按事件打一行」的日志（firstpkt / cap-trim / overflow / AWRITE / hole /
// splice / trim / fade out / stall / reopen）。一次性 init 日志三档一致，不在此列。
// 说明：off 下事件仍然被计数（ASTAT 那行照常输出），只是不出事件行。
enum AEvMode { kAEvSync = 0, kAEvOff = 1, kAEvAsync = 2 };
enum AEvType {
    kEvFirstPkt = 1, kEvCapTrim, kEvOverflow, kEvRingWrite,
    kEvHoleBridge, kEvHoleHold, kEvSplice, kEvTrim, kEvFadeOut,
    kEvStall, kEvReopenOk, kEvReopenFail,
    kEvDecFail, kEvDecGiveUp, kEvDecRecover,  // 0.3-06u：打点三件（不给 ASTAT 加列）
    kEvPlcFill                                // 0.3-06u 修法①：PLC 就地补，不再过解码器
};

AEvMode g_evMode = kAEvOff;   // 0.3-06p：默认档 = off（release 不写热路径）
bool g_evInited = false;
constexpr int kEvQCap = 8192;  // 8192 × 72 B ≈ 590 KB，够 1 s 内几千条事件
struct AEvRec {
    int type;
    long long i0, i1, i2, i3, i4, i5;
    double d0, d1;
};
AEvRec g_evQ[kEvQCap];
std::mutex g_evMtx;
int g_evHead = 0, g_evCount = 0;
long long g_evDropped = 0;
std::atomic<bool> g_evStop{false};
std::thread g_evWriter;
HANDLE g_evWake = nullptr;
FILE* g_evFile = nullptr;

const char* WTagName(int t);  // 定义在下面（RingWrite 那一节）

const char* AEvModeName() {
    switch (g_evMode) {
        case kAEvOff: return "off";
        case kAEvAsync: return "async";
        default: return "sync";
    }
}

void AEvFormat(const AEvRec& r, char* b, size_t cap) {
    switch (r.type) {
        case kEvFirstPkt:
            std::snprintf(b, cap, "AUDIO firstpkt wall=%lld\n", r.i0);
            break;
        case kEvCapTrim:
            std::snprintf(b, cap,
                          "AUDIO: ring at cap, cap-trim=%lld frames (~%lld ms) in %lld batch(es), "
                          "fade=%lld frames (~%lld ms), ring=%lld\n",
                          r.i0, r.i1, r.i2, r.i3, r.i4, r.i5);
            break;
        case kEvOverflow:
            std::snprintf(b, cap, "AUDIO: ring overflow dropped=%lld frames, forcing realign\n",
                          r.i0);
            break;
        case kEvRingWrite:
            std::snprintf(b, cap,
                          "AWRITE tag=%s frames=%lld allzero=%lld seam=%.4f plen=%lld toc=0x%02llx\n",
                          WTagName((int)r.i0), r.i1, r.i2, r.d0, r.i3,
                          (unsigned long long)r.i4);
            break;
        case kEvHoleBridge:
            std::snprintf(b, cap,
                          "AWRITE tag=hole frames=%lld skipped=0 bridge=1 mirror=1 lookahead=5ms "
                          "seam=%.4f plen=%lld toc=0x%02llx\n",
                          r.i0, r.d0, r.i1, (unsigned long long)r.i2);
            break;
        case kEvHoleHold:
            std::snprintf(b, cap,
                          "AWRITE tag=hole frames=%lld skipped=1 hold=%lld lookahead=5ms plen=%lld "
                          "toc=0x%02llx\n",
                          r.i0, r.i1, r.i2, (unsigned long long)r.i3);
            break;
        case kEvSplice:
            std::snprintf(b, cap, "AUDIO: splice insert=%lld frames (~%lld ms), ring now=%lld frames\n",
                          r.i0, r.i1, r.i2);
            break;
        case kEvTrim:
            std::snprintf(b, cap, "AUDIO: trim %lld samples (buf=%lld ms)\n", r.i0, r.i1);
            break;
        case kEvFadeOut:
            std::snprintf(b, cap, "AUDIO: fade out (held=%lld, limit=%lld)\n", r.i0, r.i1);
            break;
        case kEvStall:
            std::snprintf(b, cap, "AUDIO: decoder stall detected (packets=%lld, since=%lld ms), %s\n",
                          r.i0, r.i1, r.i2 ? "reopening decoder" : "flushing decoder");
            break;
        case kEvReopenOk:
            std::snprintf(b, cap, "AUDIO: decoder reopened\n");
            break;
        case kEvReopenFail:
            std::snprintf(b, cap, "AUDIO: decoder reopen failed（本会话音频不可用，视频不受影响）\n");
            break;
        // 0.3-06u 打点：一行一包，字段顺序与打点卡 §2.1 一致
        case kEvDecFail:
            std::snprintf(b, cap,
                          "DECFAIL since_fail_ms=%lld called_decode=%lld send_ret=%lld recv_ret=%lld "
                          "frames=%lld pktlen=%lld held=%lld\n",
                          r.i0, r.i1, r.i2, r.i3, r.i4, r.i5, (long long)r.d0);
            break;
        case kEvDecGiveUp:
            std::snprintf(b, cap, "DECGIVEUP idx=%lld held=%lld since_fail_ms=%lld pkt_seq=%lld\n",
                          r.i0, r.i1, r.i2, r.i3);
            break;
        case kEvDecRecover:
            std::snprintf(b, cap, "DECRECOVER fail_pkts=%lld since_fail_ms=%lld\n", r.i0, r.i1);
            break;
        // 0.3-06u 修法①：PLC 不再送 NULL 包，这一行替代原来的 "DECFAIL pktlen=0"。
        // 刻意不带 send_ret/recv_ret —— 修好后 PLC 分支根本不该碰解码器，字段消失本身是证据。
        case kEvPlcFill:
            std::snprintf(b, cap, "PLCFILL missing_ms=%lld held=%lld mode=%s frames=%lld\n",
                          r.i0, r.i1, r.i2 ? "silence" : "repeat", r.i3);
            break;
        default:
            b[0] = '\0';
            break;
    }
}

void AEvWriterLoop() {
    std::vector<AEvRec> batch;
    batch.reserve(512);
    char b[256];
    long long lastFlush = 0;
    for (;;) {
        batch.clear();
        {
            std::lock_guard<std::mutex> lk(g_evMtx);
            while (g_evCount > 0 && (int)batch.size() < 512) {
                batch.push_back(g_evQ[g_evHead]);
                g_evHead = (g_evHead + 1) % kEvQCap;
                g_evCount--;
            }
        }
        FILE* f = g_evFile ? g_evFile : stdout;
        for (size_t i = 0; i < batch.size(); ++i) {
            AEvFormat(batch[i], b, sizeof(b));
            std::fputs(b, f);
        }
        const bool stopping = g_evStop.load();
        if (!batch.empty()) {
            const long long now = NowMs();
            if (stopping || now - lastFlush >= 200) {
                std::fflush(f);
                lastFlush = now;
            }
        } else {
            std::fflush(f);
            if (stopping) break;
            if (g_evWake) {
                WaitForSingleObject(g_evWake, 50);
            } else {
                std::this_thread::sleep_for(std::chrono::milliseconds(50));
            }
        }
    }
}

// 事件入口。silent 直接返回；async 只入队；sync 是原来的 printf + fflush。
void AEvPost(int type, long long i0 = 0, long long i1 = 0, long long i2 = 0,
             long long i3 = 0, long long i4 = 0, long long i5 = 0,
             double d0 = 0.0, double d1 = 0.0) {
    if (g_evMode == kAEvOff) return;
    AEvRec r;
    r.type = type;
    r.i0 = i0;
    r.i1 = i1;
    r.i2 = i2;
    r.i3 = i3;
    r.i4 = i4;
    r.i5 = i5;
    r.d0 = d0;
    r.d1 = d1;
    if (g_evMode == kAEvAsync) {
        bool wasEmpty = false;
        {
            std::lock_guard<std::mutex> lk(g_evMtx);
            if (g_evCount >= kEvQCap) {
                g_evDropped++;
                return;
            }
            wasEmpty = (g_evCount == 0);
            g_evQ[(g_evHead + g_evCount) % kEvQCap] = r;
            g_evCount++;
        }
        if (wasEmpty && g_evWake) SetEvent(g_evWake);
        return;
    }
    char b[256];
    AEvFormat(r, b, sizeof(b));
    std::fputs(b, stdout);
    std::fflush(stdout);
}

void AEvInitOnce() {
    if (g_evInited) return;
    g_evInited = true;
    // 0.3-06p：默认 off。解析严格匹配前缀，未知值不静默降级——打印拒绝行后按 off 运行。
    const char* m = std::getenv("SML_AWRITE_MODE");
    const char* rejected = nullptr;
    g_evMode = kAEvOff;
    if (m && m[0]) {
        if (m[0] == 'a' || m[0] == 'A') {
            g_evMode = kAEvAsync;
        } else if ((m[0] == 'o' || m[0] == 'O') && (m[1] == 'f' || m[1] == 'F')) {
            g_evMode = kAEvOff;
        } else if ((m[0] == 's' || m[0] == 'S') && (m[1] == 'i' || m[1] == 'I')) {
            g_evMode = kAEvOff;   // silent 是 06o 档 B 的旧名，作 off 别名保留
        } else if ((m[0] == 's' || m[0] == 'S') && (m[1] == 'y' || m[1] == 'Y')) {
            g_evMode = kAEvSync;
        } else {
            rejected = m;         // 未知值：不认，报出来
            g_evMode = kAEvOff;
        }
    }
    if (rejected) {
        std::printf("AUDIO awrite: 无法识别的 SML_AWRITE_MODE=\"%s\"，按 off 运行（可选 off/async/sync）\n",
                    rejected);
    }
#if !defined(SML_PRIVATE_DIAG)
    if (g_evMode == kAEvSync) {
        std::printf("AUDIO awrite: 发布构建已剔除 sync（热路径写盘），请求被拒绝，按 off 运行\n");
        g_evMode = kAEvOff;
    }
#endif
    if (g_evMode == kAEvAsync) {
        const char* p = std::getenv("SML_AWRITE_FILE");
        if (p && p[0]) {
            g_evFile = std::fopen(p, "w");
            if (!g_evFile) {
                std::printf("AUDIO awrite: 打不开事件文件 %s，退回 stdout\n", p);
            }
        }
        g_evWake = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        g_evStop.store(false);
        g_evWriter = std::thread(AEvWriterLoop);
    }
    std::printf("AUDIO awrite mode=%s build=%s private=%s（默认 off：热路径不写盘；async=诊断档队列落盘；sync=仅私有诊断构建可复现历史）\n",
                AEvModeName(), kAEvBuild, kPrivateDiag ? "on" : "off");
    std::fflush(stdout);
}

void AEvShutdown() {
    if (g_evMode != kAEvAsync) return;
    if (!g_evInited) return;
    g_evStop.store(true);
    if (g_evWake) SetEvent(g_evWake);
    if (g_evWriter.joinable()) g_evWriter.join();
    if (g_evFile) {
        std::fflush(g_evFile);
        std::fclose(g_evFile);
        g_evFile = nullptr;
    }
    if (g_evWake) {
        CloseHandle(g_evWake);
        g_evWake = nullptr;
    }
    g_evInited = false;  // 允许下一次 AudioInit 重新起线程（模式仍沿用 env）
}

int RingMs() {
    std::lock_guard<std::mutex> lk(g_ringMtx);
    return (int)((long long)g_ringCount * 1000 / kOutRate);
}

// 0.3-06o：每次真削掉（毫秒）登记一笔。5 s 桶按「满 5 s 翻桶、记峰值」算，
// 与 ASTAT 的 10 s 窗解耦：trim_5s 报的是本窗内出现过的最大 5 s 累计削量。
void NoteTrimApplied(long long ms) {
    const long long now = NowMs();
    g_lastTrimEventMs.store(now);
    if (ms <= 0) return;
    std::lock_guard<std::mutex> lk(g_trim5sMtx);
    if (g_trim5sStartMs == 0) g_trim5sStartMs = now;
    if (now - g_trim5sStartMs >= 5000) {
        g_trim5sCur = 0;
        g_trim5sStartMs = now;
    }
    g_trim5sCur += ms;
    if (g_trim5sCur > g_trim5sPeak) g_trim5sPeak = g_trim5sCur;
}

void BufSample() {
    // 待播时长 = 库内队列 + 环形缓冲，两个都是「已经收到但还没放出去」的音频。
    const int queueMs = LiGetPendingAudioDuration();
    const int ringMs = RingMs();
    const int pending = queueMs + ringMs;
    std::lock_guard<std::mutex> lk(g_winMtx);
    if (g_winBufMin < 0 || pending < g_winBufMin) g_winBufMin = pending;
    if (pending > g_winBufMax) g_winBufMax = pending;
    if (ringMs > g_winRingMax) g_winRingMax = ringMs;  // H3：环缓冲单独记峰值，用来验 kRingCapMs
    g_winBufSum += pending;
    g_winBufN++;
}

// TrimRing 定义在 RingPush 之后（它要用 kTrimFadeFrames），RingPush 到顶时也要用它，先声明。
long long TrimRing(int frames, int fadeFrames);
// 0.3-06f V3'：环形缓冲到顶时不再「整环清空 + 重新对齐」。
// 整环清空丢的是约 200 ms 已收音频，客户端就是一段 200 ms 以上的静音（实测 450–800 ms），
// 这正是 V3' 判不过的那类断音。改成：先按等功率交叉淡化把最旧的削到目标水位（kTrimTargetMs），
// 腾出空间继续放；只有「削不动」（削完还塞不下这一包）才退回整环重置。
// 注意：不许因此调大 kRingCapMs，上限仍是 200 ms。
void RingPush(const int16_t* frames, int n) {
    if (n <= 0) return;
    // 0.3-06h H2：量包到达间隙（成簇/空档），只统计不改行为。
    {
        const long long now = NowMs();
        g_lastPktMsEver.store(now);
        const long long prev = g_lastPushMs.exchange(now);
        if (prev != 0) {
            const long long gap = now - prev;
            const int slot = g_gapHistN.fetch_add(1);
            if (slot < kGapHistMax) g_gapHist[slot] = (int)(gap > INT_MAX ? INT_MAX : gap);
            if (gap > g_gapMax.load()) g_gapMax.store(gap);
            if (gap > 100) g_gapN100.fetch_add(1);
            if (gap > 50) g_gapN50.fetch_add(1);
        } else {
            // 本会话第一个包：打一个墙钟，用来和主机 AENC pkt=1 对齐（H3）。
            const long long wall = WallMs();
            long long expect = 0;
            if (g_firstPktWall.compare_exchange_strong(expect, wall)) {
                AEvPost(kEvFirstPkt, wall);
            }
        }
    }
    // G1：入环帧数（含後面顶满被丢的那部分）
    g_winInFrames.fetch_add(n);
    g_inFrames.fetch_add(n);
    size_t need;
    {
        std::lock_guard<std::mutex> lk(g_ringMtx);
        need = g_ringCount + (size_t)n;
        if (need <= (size_t)kRingCapFrames) {
            for (int f = 0; f < n; ++f) {
                const size_t idx = (g_ringHead + g_ringCount) % (size_t)kRingCapFrames;
                g_ring[idx * kOutChannels + 0] = frames[f * kOutChannels + 0];
                g_ring[idx * kOutChannels + 1] = frames[f * kOutChannels + 1];
                g_ringCount++;
            }
            return;
        }
    }

    // 0.3-06m（第三版）：接缝数 = 咔声数。同一窗里一次削够，只留一道接缝。
    // 单次削量上限仍是 20 ms（130 ms 大砍的教训不能丢）；超过 20 ms 的部分按 20 ms 分批，
    // 但淡化长度按「总削量」算（fade = clamp(总/8, 4, 12) ms），各批淡化首尾相接，
    // 听感上是一道连续的过渡，而不是 N 道台阶。
    const size_t targetFrames = (size_t)(kOutRate * g_trimTargetMs / 1000);
    {
        size_t ringCount;
        {
            std::lock_guard<std::mutex> lk(g_ringMtx);
            ringCount = g_ringCount;
            if (ringCount + (size_t)n <= (size_t)kRingCapFrames) {
                for (int f = 0; f < n; ++f) {
                    const size_t idx = (g_ringHead + g_ringCount) % (size_t)kRingCapFrames;
                    g_ring[idx * kOutChannels + 0] = frames[f * kOutChannels + 0];
                    g_ring[idx * kOutChannels + 1] = frames[f * kOutChannels + 1];
                    g_ringCount++;
                }
                return;
            }
        }
        long long cutWanted = (long long)(ringCount + (size_t)n) - (long long)targetFrames;
        if (cutWanted > 0) {
            const int fade = FadeFramesForFrames(cutWanted);
            const long long stepFrames = kOutRate * kTrimStepMs / 1000;
            // 裁定 2：批间不许裸跳——每批不长于淡化窗口，相邻批的淡化首尾相接。
            const long long chunkLimit = (stepFrames < fade) ? stepFrames : fade;
            long long done = 0;
            int batches = 0;
            while (done < cutWanted && batches < 256) {
                long long chunk = cutWanted - done;
                if (chunk > chunkLimit) chunk = chunkLimit;
                const long long cut = TrimRing((int)chunk, fade);
                if (cut <= 0) break;
                done += cut;
                batches++;
                g_trimMs.fetch_add(cut * 1000 / kOutRate);
                g_trimEvents.fetch_add(1);
                g_winTrim.fetch_add(1);
                NoteTrimApplied(cut * 1000 / kOutRate);
                if (cut < chunk) break;
            }
            if (done > 0) {
                AEvPost(kEvCapTrim, done, done * 1000 / kOutRate, batches, fade,
                        fade * 1000 / kOutRate, (long long)ringCount);
            }
            std::lock_guard<std::mutex> lk(g_ringMtx);
            if (g_ringCount + (size_t)n <= (size_t)kRingCapFrames) {
                for (int f = 0; f < n; ++f) {
                    const size_t idx = (g_ringHead + g_ringCount) % (size_t)kRingCapFrames;
                    g_ring[idx * kOutChannels + 0] = frames[f * kOutChannels + 0];
                    g_ring[idx * kOutChannels + 1] = frames[f * kOutChannels + 1];
                    g_ringCount++;
                }
                return;
            }
        }
    }

    // 兜底：真削不动（例如一包就超过目标水位），才整环重置并报警。
    std::lock_guard<std::mutex> lk(g_ringMtx);
    // A4：溢出不许"丢最旧但照旧接着放"（那会把时间轴撕开还不报警）。
    // 记一笔、打日志、清空旧帧回到预缓冲，重新对齐后再继续。
    const long long droppedFrames = (long long)g_ringCount;
    g_drops.fetch_add(droppedFrames);
    g_winDrops.fetch_add(droppedFrames);
    g_realigns.fetch_add(1);
    g_winRealigns.fetch_add(1);
    AEvPost(kEvOverflow, droppedFrames);
    g_ringHead = 0;
    g_ringCount = 0;
    g_prefilling = true;
    need = (size_t)n;
    if (need > (size_t)kRingCapFrames) need = (size_t)kRingCapFrames;  // 理论上到不了：一包 <= 20 ms
    for (int f = 0; f < n; ++f) {
        const size_t idx = (g_ringHead + g_ringCount) % (size_t)kRingCapFrames;
        g_ring[idx * kOutChannels + 0] = frames[f * kOutChannels + 0];
        g_ring[idx * kOutChannels + 1] = frames[f * kOutChannels + 1];
        g_ringCount++;
    }
}

// 0.3-06m（第五版）：进环只有一个入口，每一块都必须带来源标签。
//
// 起因：T1d22 在 164.2555 s 出现一个 10 ms 零洞，同窗 trim/insert/und/lost/plc 全是 0，
// 现有计数无法回答"这块零是谁写进去的"。所以把入环收敛成 RingWrite(frames, n, tag)，
// tag ∈ {decoded, plc, held, fallback, pad, hole}：
//   decoded  = 真解出来的帧，原样入环；
//   plc      = 丢包时让 libopus 做的丢包隐藏（不是我们填零）；
//   held     = 重复上一帧兜底；
//   fallback = 兜底到上限后占时间轴的静音；
//   pad      = 预缓冲/欠载补的静音；
//   hole     = decoded 块内部突然全零（主机侧采集空档一类的"洞"）。
// 规则：tag != decoded 的一律过等功率淡化（head 淡入 / tail 淡出，长度
// clamp(量/8,4,12) ms），不许留裸边沿；每次非 decoded 写入打一条 AWRITE 事件日志。
enum WTag { kWTagDecoded = 0, kWTagPlc, kWTagHeld, kWTagFallback, kWTagPad, kWTagHole, kWTagCount };
const char* WTagName(int t) {
    switch (t) {
        case kWTagDecoded: return "decoded";
        case kWTagPlc: return "plc";
        case kWTagHeld: return "held";
        case kWTagFallback: return "fallback";
        case kWTagPad: return "pad";
        case kWTagHole: return "hole";
        default: return "?";
    }
}
std::atomic<long long> g_wtag[kWTagCount];
std::atomic<long long> g_winWtag[kWTagCount];
std::atomic<long long> g_holeEvents{0};   // 累计"解出来的块里带洞"的次数
int g_curPktLen = -1;                     // 当前解码的这一包字节数（-1 = 未知/PLC）
unsigned g_curPktToc = 0;                 // 当前包的 TOC 首字节（带宽/帧长配置在高 5 bit）
double g_lastWritten = 0.0;               // 上一次入环的最后一个样本（归一化），只给接缝日志用
double g_prevWritten = 0.0;               // 倒数第二个入环样本（算斜率用）

void RingWriteEx(const int16_t* frames, int n, int tag, bool headFade, bool tailFade, bool log) {
    if (!frames || n <= 0) return;
    if (tag < 0 || tag >= kWTagCount) tag = kWTagPad;
    const int16_t* src = frames;
    std::vector<int16_t> tmp;
    bool allZero = true;
    for (int i = 0; i < n * kOutChannels && allZero; ++i) {
        if (frames[i] != 0) allZero = false;
    }
    if (headFade || tailFade) {
        tmp.assign(frames, frames + (size_t)n * kOutChannels);
        const int fade = FadeFramesForFrames(n);
        const double kPi2 = 1.5707963267948966;  // π/2，等功率升余弦
        for (int i = 0; i < fade && i < n; ++i) {
            const double g = std::sin(kPi2 * (double)i / (double)fade);
            if (headFade) {
                tmp[(size_t)i * kOutChannels + 0] = (int16_t)lrint(tmp[(size_t)i * kOutChannels + 0] * g);
                tmp[(size_t)i * kOutChannels + 1] = (int16_t)lrint(tmp[(size_t)i * kOutChannels + 1] * g);
            }
            if (tailFade) {
                const int j = n - 1 - i;
                tmp[(size_t)j * kOutChannels + 0] = (int16_t)lrint(tmp[(size_t)j * kOutChannels + 0] * g);
                tmp[(size_t)j * kOutChannels + 1] = (int16_t)lrint(tmp[(size_t)j * kOutChannels + 1] * g);
            }
        }
        src = tmp.data();
    }
    if (log) {
        const double head = (double)src[0] / 32768.0;
        const double seam = std::fabs(head - g_lastWritten);
        AEvPost(kEvRingWrite, tag, n, allZero ? 1 : 0, g_curPktLen, (long long)g_curPktToc,
                0, seam);
    }
    g_wtag[tag].fetch_add(1);
    g_winWtag[tag].fetch_add(1);
    RingPush(src, n);
    g_prevWritten = (n >= 2) ? (double)src[(size_t)(n - 2) * kOutChannels] / 32768.0 : g_lastWritten;
    g_lastWritten = (double)src[(size_t)(n - 1) * kOutChannels] / 32768.0;
}

// 第六版：块与块之间一律走「扣尾 + 下一块头部等功率交叉淡化」。
// 这样无论上一块是 decoded / hole / plc / 静音，接缝两端都是熔在一起的，
// 不会出现"淡到零再硬跳"那种凹口 + 过冲，也不会留样本级台阶。
// 第六版的两个"接缝缝合"尝试都失败了，代码回到第五版口径（非 decoded 块两端等功率淡化）：
//   A) 扣尾 + 下一块头部交叉淡化：每块会少写 fade 帧，等于漏采样（T1d28 实测静音/抖动）。
//   B) 从环里窥尾、把本块头端与环尾交叉淡化：环尾和本块头不是同一时间段，
//      等于把旧样本塞进新时间槽，产生 200 Hz 调幅边带（T1d32 实测 dx p99 0.018、硬边沿 219k）。
// 结论：不重叠就没有交叉淡化可言。接缝只能靠"淡化 + 相位连续"本身，不靠事后缝合。
void RingWrite(const int16_t* frames, int n, int tag) {
    if (!frames || n <= 0) return;
    if (tag < 0 || tag >= kWTagCount) tag = kWTagPad;
    if (tag == kWTagDecoded) {
        RingWriteEx(frames, n, tag, false, false, false);
        return;
    }
    RingWriteEx(frames, n, tag, true, true, true);
}

int RingRead(int16_t* out, int maxFrames) {
    std::lock_guard<std::mutex> lk(g_ringMtx);
    const int n = (int)(g_ringCount < (size_t)maxFrames ? g_ringCount : (size_t)maxFrames);
    for (int f = 0; f < n; ++f) {
        const size_t idx = (g_ringHead % (size_t)kRingCapFrames) * kOutChannels;
        out[f * kOutChannels + 0] = g_ring[idx + 0];
        out[f * kOutChannels + 1] = g_ring[idx + 1];
        g_ringHead = (g_ringHead + 1) % (size_t)kRingCapFrames;
        g_ringCount--;
    }
    return n;
}

// 从环形缓冲头部削掉 n 帧（最旧的），返回实际削掉的帧数。A3 用。
// C1：默认做等功率交叉淡化——把「被削那段的头 fade 帧」和「削完真正接着播的 fade 帧」
// 混音后写回新头部，过渡没有台阶，不制造爆音。SML_AUDIO_TRIM_RAW=1 时才退回裸删。
long long TrimRing(int frames, int fadeFrames = -1) {
    if (frames <= 0) return 0;
    std::lock_guard<std::mutex> lk(g_ringMtx);
    size_t n = (size_t)frames;
    if (n > g_ringCount) n = g_ringCount;
    if (n == 0) return 0;
    // 0.3-06m：淡化长度可以按本次削量放大（合并削时用），默认仍是 kTrimFadeFrames。
    if (fadeFrames <= 0) fadeFrames = kTrimFadeFrames;
    // 0.3-06l-b：削前水位（毫秒），用于判断「是不是打满才削」。
    const int ringBeforeMs = (int)(g_ringCount * 1000 / kOutRate);
    if (!g_trimRaw && g_ringCount > n) {
        size_t fade = (size_t)fadeFrames;
        if (fade > n) fade = n;                      // 削得比淡化还短：淡化跟着缩短
        if (fade > g_ringCount - n) fade = g_ringCount - n;  // 后面没帧可混就不混
        for (size_t i = 0; i < fade; ++i) {
            const size_t oldIdx = (g_ringHead + i) % (size_t)kRingCapFrames;          // 本来接着该放的
            const size_t newIdx = (g_ringHead + n + i) % (size_t)kRingCapFrames;      // 削完之后接着放的
            const double w = (double)(i + 1) / (double)(fade + 1);
            const double wOut = std::cos(w * 1.5707963267948966);  // 等功率：cos 淡出
            const double wIn = std::sin(w * 1.5707963267948966);   // 等功率：sin 淡入
            for (int c = 0; c < kOutChannels; ++c) {
                const double a = (double)g_ring[oldIdx * kOutChannels + c];
                const double b = (double)g_ring[newIdx * kOutChannels + c];
                g_ring[newIdx * kOutChannels + c] = (int16_t)lrint(a * wOut + b * wIn);
            }
        }
    }
    g_ringHead = (g_ringHead + n) % (size_t)kRingCapFrames;
    g_ringCount -= n;
    // 0.3-06l-b：削量记账。trim 次数之外必须能看出「每次削了多少毫秒」，否则
    // 「一次砍掉 150 ms」和「削 20 次各 10 ms」在日志里长得一模一样。
    {
        const long long cutMs = (long long)n * 1000 / kOutRate;
        g_winTrimMs.fetch_add(cutMs);
        long long prev = g_winRimaxMs.load();
        while (cutMs > prev && !g_winRimaxMs.compare_exchange_weak(prev, cutMs)) {
        }
        int prevRing = g_winRingBeforeMax.load();
        while (ringBeforeMs > prevRing &&
               !g_winRingBeforeMax.compare_exchange_weak(prevRing, ringBeforeMs)) {
        }
    }
    // G4：削掉的帧记进「不算进声卡」的账上，ppm 才能只反映真漂移。
    g_winTrimFrames.fetch_add((long long)n);
    g_trimFrames.fetch_add((long long)n);
    return (long long)n;
}

int PendingMs() { return LiGetPendingAudioDuration() + RingMs(); }

// 0.3-06m：插一段（大误差向上修正）。把「即将要放的前 frames 帧」复制一份插在它前面，
// 时间轴延长 frames，接缝处用 2 ms 等功率交叉淡化混过去。
// 只在闭环判断「水位被打得太低、再等就必然欠载」时调用，且有空间才做。
long long SpliceInsert(int frames) {
    if (frames <= 0) return 0;
    std::lock_guard<std::mutex> lk(g_ringMtx);
    if (g_ringCount == 0) return 0;
    size_t f = (size_t)frames;
    if (f > g_ringCount) f = g_ringCount;
    if (g_ringCount + f > (size_t)kRingCapFrames) {
        const size_t room = (size_t)kRingCapFrames - g_ringCount;
        if (room == 0) return 0;
        f = room;
    }
    static std::vector<int16_t> tmp;
    tmp.resize((g_ringCount + f) * kOutChannels);
    for (size_t i = 0; i < g_ringCount; ++i) {
        const size_t idx = ((g_ringHead + i) % (size_t)kRingCapFrames) * kOutChannels;
        tmp[i * kOutChannels + 0] = g_ring[idx + 0];
        tmp[i * kOutChannels + 1] = g_ring[idx + 1];
    }
    // 前 f 帧复制到最前面（要倒着写，避免覆盖源）
    for (size_t i = f; i-- > 0;) {
        const size_t src = i + f;
        tmp[i * kOutChannels + 0] = tmp[src * kOutChannels + 0];
        tmp[i * kOutChannels + 1] = tmp[src * kOutChannels + 1];
    }
    // 接缝淡化（两端都要做，06m 修正）：原来只淡了尾部，头部是裸跳——
    // 上一帧接到 O[f] 而不是 O[0]，相位差直接成台阶。T1d14 16.3 s 那声「咔」
    // 就是这条：insert=8、pjmax=80、相邻样本跳变 0.080、高频高出本底 37 dB。
    // 头端淡入：从「本来该放的 O[i]」混到「复制段的 O[f+i]」，w 从 0 涨到 1，起点连续。
    // 尾端淡出：从复制段尾巴混回真正的续接内容，终点连续。
    size_t fade = (size_t)FadeFramesForFrames((long long)f);
    if (fade > f) fade = f;
    if (fade > g_ringCount) fade = g_ringCount;
    for (size_t i = 0; i < fade; ++i) {
        const size_t dup = i;            // 复制段（= O[f+i]）
        const size_t orig = f + i;       // 本来该放的（= O[i]）
        const double w = (double)(i + 1) / (double)(fade + 1);
        const double wOut = std::cos(w * 1.5707963267948966);
        const double wIn = std::sin(w * 1.5707963267948966);
        for (int c = 0; c < kOutChannels; ++c) {
            const double x = (double)tmp[orig * kOutChannels + c] * wOut;
            const double y = (double)tmp[dup * kOutChannels + c] * wIn;
            tmp[dup * kOutChannels + c] = (int16_t)lrint(x + y);
        }
    }
    for (size_t i = 0; i < fade; ++i) {
        const size_t a = f - fade + i;   // 复制段的尾巴
        const size_t b = f + i;          // 真实续接的头
        const double w = (double)(i + 1) / (double)(fade + 1);
        const double wOut = std::cos(w * 1.5707963267948966);
        const double wIn = std::sin(w * 1.5707963267948966);
        for (int c = 0; c < kOutChannels; ++c) {
            const double x = (double)tmp[a * kOutChannels + c] * wOut;
            const double y = (double)tmp[b * kOutChannels + c] * wIn;
            tmp[a * kOutChannels + c] = (int16_t)lrint(x + y);
        }
    }
    const size_t total = g_ringCount + f;
    for (size_t i = 0; i < total; ++i) {
        const size_t idx = ((g_ringHead + i) % (size_t)kRingCapFrames) * kOutChannels;
        g_ring[idx + 0] = tmp[i * kOutChannels + 0];
        g_ring[idx + 1] = tmp[i * kOutChannels + 1];
    }
    g_ringCount = total;
    g_inserts.fetch_add(1);
    g_winInserts.fetch_add(1);
    AEvPost(kEvSplice, (long long)f, (long long)f * 1000 / kOutRate, (long long)g_ringCount);
    return (long long)f;
}

// ── G2：输出端自适应重采样（方案 A）─────────────────────────────────────────
// 数据流：解码 → 环缓冲(48k s16) → swr(可变比例) → 输出暂存 → WASAPI。
// 闭环只认「环缓冲水位」这一个量：水位高就把比例往上推（多吃一点入帧），水位低就往下压。
// 比例差异全部由 swr 的采样数增减吸收，环里不删帧、不清环，因此没有周期性断音。
int StageFrames() { return (int)g_stageCount; }

void StagePush(const int16_t* src, int n) {
    if (n <= 0 || g_stage.empty()) return;
    for (int f = 0; f < n; ++f) {
        if (g_stageCount >= (size_t)kStageCapFrames) {  // 真满了丢最旧（正常到不了）
            g_stageHead = (g_stageHead + 1) % (size_t)kStageCapFrames;
            g_stageCount--;
        }
        const size_t idx = (g_stageHead + g_stageCount) % (size_t)kStageCapFrames;
        g_stage[idx * kOutChannels + 0] = src[(size_t)f * kOutChannels + 0];
        g_stage[idx * kOutChannels + 1] = src[(size_t)f * kOutChannels + 1];
        g_stageCount++;
    }
}

int StagePop(int16_t* dst, int n) {
    if (g_stage.empty()) return 0;
    const int c = (int)(g_stageCount < (size_t)n ? g_stageCount : (size_t)n);
    for (int f = 0; f < c; ++f) {
        const size_t idx = g_stageHead;
        dst[(size_t)f * kOutChannels + 0] = g_stage[idx * kOutChannels + 0];
        dst[(size_t)f * kOutChannels + 1] = g_stage[idx * kOutChannels + 1];
        g_stageHead = (g_stageHead + 1) % (size_t)kStageCapFrames;
        g_stageCount--;
    }
    return c;
}

void ResetStage() { g_stageHead = 0; g_stageCount = 0; }

bool InitResampler() {
    if (g_swr) swr_free(&g_swr);
    AVChannelLayout layout;
    av_channel_layout_default(&layout, kOutChannels);
    SwrContext* swr = nullptr;
    const int ret = swr_alloc_set_opts2(&swr, &layout, AV_SAMPLE_FMT_S16, kOutRate, &layout,
                                        AV_SAMPLE_FMT_S16, kOutRate, SWR_FLAG_RESAMPLE, nullptr);
    if (ret < 0 || !swr) {
        std::printf("AUDIO init failed: swr_alloc_set_opts2 失败 (%d)\n", ret);
        return false;
    }
    if (swr_init(swr) < 0) {
        std::printf("AUDIO init failed: swr_init 失败\n");
        swr_free(&swr);
        return false;
    }
    g_swr = swr;
    g_stage.assign((size_t)kStageCapFrames * kOutChannels, 0);
    ResetStage();
    g_resampPpm = 0.0;
    g_resampInt = 0.0;
    g_resampErrEma = 0.0;
    g_resampLastMs = 0;
    std::printf("AUDIO resampler: libswresample %d Hz→%d Hz（可变比例，目标水位 %d ms，限幅 ±%d ppm）\n",
                kOutRate, kOutRate, kWaterTargetMs, (int)kResampMaxPpm);
    return true;
}

// 100 ms 一次：读水位、算 r、把比例差异交给 swr。r>1 = 多消耗入帧（放快一点）。
void UpdateResamp(long long now) {
    if (!g_swr) return;
    if (g_resampLastMs == 0) {
        g_resampLastMs = now;
        return;
    }
    const long long dt = now - g_resampLastMs;
    if (dt < kResampUpdateMs) return;
    g_resampLastMs = now;
    const double dtSec = (double)dt / 1000.0;
    const double rawErr = (double)RingMs() - (double)kWaterTargetMs;
    g_resampErrEma += kResampErrEma * (rawErr - g_resampErrEma);  // τ≈0.6 s
    double err = g_resampErrEma;
    // 0.3-06m：大误差不许用「变频硬追」。06l 实测跑出 resamp≈-7000 ppm 稳态、整段音高
    // 低 0.72%，就是水位被打低后闭环猛拉比例造成的。
    // 现在：|err| > 30 ms 一律走「丢一段 / 插一段 + 2 ms 淡化」把水位搬回来，
    // 变频只负责 ±30 ms 以内的慢速修正（限幅 ±1500 ppm）。
    if (err > kBigErrMs) {
        long long want = (long long)(err - 15.0) * kOutRate / 1000;  // 追到目标 ±15 ms 以内
        // 0.3-06m（第三版）：同一窗内只留一道接缝——淡化长度按「这一次要削的总量」算，
        // 超过 20 ms 的部分照样按 20 ms 分批，但各批共用同一个 fade，首尾相接。
        const int fade = FadeFramesForFrames(want);
        const int stepFrames = kOutRate * kTrimStepMs / 1000;
        const int chunkLimit = stepFrames < fade ? stepFrames : fade;
        while (want > 0) {
            int step = want > chunkLimit ? chunkLimit : (int)want;
            const long long cut = TrimRing(step, fade);
            if (cut <= 0) break;
            g_trimMs.fetch_add(cut * 1000 / kOutRate);
            g_trimEvents.fetch_add(1);
            g_winTrim.fetch_add(1);
            want -= cut;
        }
        g_resampErrEma = 0.0;
        g_resampInt *= 0.3;
        err = (double)RingMs() - (double)kWaterTargetMs;
    } else if (err < -kBigErrMs && RingMs() < 40) {
        // 只有「水真的快见底」（<40 ms）才插段；否则起播后水位本来就从 60 ms 起步，
        // 和 110 ms 目标的差不是故障，交给慢速变频即可（不然一起播就插两段，纯属添乱）。
        //
        // 0.3-06m 裁定 1：起播爬坡期一律禁止插段。
        // 实测 T1d18 起播 9.58 s 那声咔就是这里的锅：prebuffer 刚过、水位在爬坡，
        // err 天然比 30 ms 大，插段被反复触发（insert=3、phasejump=7、pjmax=168‰）。
        // 起播期水位不足靠多预填充补，不许用插段去追。
        const long long firstOutMs = g_firstOutMs.load();
        const bool inWarmup =
            (firstOutMs < 0) || (NowMs() - g_audioStartMs - firstOutMs <= kWarmupNoInsertMs);
        const bool ringBelowTarget = RingMs() < (g_trimTargetMs - kWarmupRingMarginMs);
        if (g_prefilling || inWarmup || ringBelowTarget) {
            g_insertBlocked.fetch_add(1);
            return;  // 只留 trim 与慢速变频，不插段
        }
        long long want = (long long)(-err - 15.0) * kOutRate / 1000;
        const int stepFrames = kOutRate * kTrimStepMs / 1000;
        while (want > 0) {
            int step = want > stepFrames ? stepFrames : (int)want;
            const long long ins = SpliceInsert(step);
            if (ins <= 0) break;
            want -= ins;
        }
        g_resampErrEma = 0.0;
        g_resampInt *= 0.3;
        err = (double)RingMs() - (double)kWaterTargetMs;
    }
    g_resampInt += err * dtSec;
    const double maxInt = kResampMaxPpm / 2.0 / kResampKi;  // 积分单独最到半程，防积到失稳
    if (g_resampInt > maxInt) g_resampInt = maxInt;
    if (g_resampInt < -maxInt) g_resampInt = -maxInt;
    double ppm = kResampKp * err + kResampKi * g_resampInt;
    if (ppm > kResampMaxPpm) ppm = kResampMaxPpm;
    if (ppm < -kResampMaxPpm) ppm = -kResampMaxPpm;
    g_resampPpm = ppm;
    // ppm>0（环太满，要放快）= 每 100 ms 少输出 ppm×100ms 个采样 → delta 取负。
    const int delta = -(int)lrint(ppm * 1e-6 * (double)kResampWindowFrames);
    static int s_compFail = 0;
    if (swr_set_compensation(g_swr, delta, kResampWindowFrames) < 0) {
        if (s_compFail++ < 3) std::printf("AUDIO warn: swr_set_compensation(%d) 失败\n", delta);
        g_resampPpm = 0.0;  // 补偿没生效就不许报一个假的 resamp
    }
}

// 把输出暂存补到至少 needFrames：从环里取、过 swr、压进暂存。
void RefillStage(int needFrames) {
    if (!g_swr || g_stage.empty()) return;
    int guard = 0;
    while (StageFrames() < needFrames && guard++ < 8) {
        int want = needFrames - StageFrames();
        if (want > kResampWindowFrames) want = kResampWindowFrames;  // 一轮最多喂 100 ms
        const int inWant = want + 64;                                // 给补偿差额留裕量
        g_stageIn.resize((size_t)inWant * kOutChannels);
        const int got = RingRead(g_stageIn.data(), inWant);
        if (got <= 0) break;  // 环空了：交给欠载路径补静音
        const int outCap = got + 128;
        g_stageOut.resize((size_t)outCap * kOutChannels);
        uint8_t* outPlane[1] = {(uint8_t*)g_stageOut.data()};
        const uint8_t* inPlane[1] = {(const uint8_t*)g_stageIn.data()};
        const int converted = swr_convert(g_swr, outPlane, outCap, inPlane, got);
        if (converted <= 0) break;
        StagePush(g_stageOut.data(), converted);
    }
}

// 0.3-06e：记录一次「抖动事件」（PLC / 丢包 / 欠载），抖动缓冲据此逐级加。
void MarkStress() { g_lastStressMs.store(NowMs(), std::memory_order_relaxed); }

// 0.3-06e E2：设置增益目标，启动一条 kFadeFrames 的线性斜坡（对幅度而言，等功率意义上
// 25 ms 已足够平滑，听感是收音/放开，不是断电/爆点）。
void StartGainRamp(double target) {
    if (target == g_gainTarget && g_gainRemain == 0) return;
    g_gainTarget = target;
    g_gainStep = (target - g_outGain) / (double)kFadeFrames;
    g_gainRemain = kFadeFrames;
}

// 逐样本推进增益斜坡；斜坡走完时精确落在目标值，不留残差。
void ApplyGainRamp(int16_t* pcm, int frames) {
    for (int f = 0; f < frames; ++f) {
        if (g_gainRemain > 0) {
            g_outGain += g_gainStep;
            if (--g_gainRemain == 0) g_outGain = g_gainTarget;
        }
        if (g_outGain >= 1.0) continue;  // 常态：不碰样本
        const double g = g_outGain;
        pcm[(size_t)f * kOutChannels + 0] = (int16_t)lrint((double)pcm[(size_t)f * kOutChannels + 0] * g);
        pcm[(size_t)f * kOutChannels + 1] = (int16_t)lrint((double)pcm[(size_t)f * kOutChannels + 1] * g);
    }
}

// 0.3-06m：输出流相位跳变（听感"咔嗒"）检测，只看左声道。
// 判据：相邻样本跳变量 d 超过「本底斜率的 10 倍」且超过绝对门限 0.02（≈-34 dBFS）。
// 目的：让「trim=0 却听到咔嗒」（06l 421 s 那次）这种事件有计数器可查、可证伪，
// 同时也能抓削段接缝 / 丢插段接缝 / 静音断口 / 重采样相位跳。
double g_pjPrev = 0.0;      // 上一个输出样本（归一化）
double g_pjSlopeEma = 0.0;  // 本底 |Δx| 的滑动均值
void DetectPhaseJump(const int16_t* buf, int frames) {
    if (!buf || frames <= 0) return;
    for (int f = 0; f < frames; ++f) {
        const double x = (double)buf[(size_t)f * kOutChannels] / 32768.0;
        const double d = std::fabs(x - g_pjPrev);
        const double thr = g_pjSlopeEma * 10.0 > 0.02 ? g_pjSlopeEma * 10.0 : 0.02;
        if (std::fabs(g_pjPrev) > 0.01 && d > thr) {
            g_phaseJumps.fetch_add(1);
            g_winPhaseJumps.fetch_add(1);
            const long long pj = (long long)lrint(d * 1000.0);  // 千分之一满量程
            if (pj > g_pjMax.load()) g_pjMax.store(pj);
            if (pj > g_winPjMax.load()) g_winPjMax.store(pj);
        }
        g_pjSlopeEma += 0.002 * (d - g_pjSlopeEma);
        g_pjPrev = x;
    }
}

// 0.3-06m：欠载补静音前后的接缝淡化。实测 702.9–704.6 s 有一串宽带台阶（30 dB 级），
// 位置全落在渲染回调边界上，听感就是"咔 + 滋啦"。补静音前先把尾巴淡下去，恢复时再淡进来。
bool g_resumeFadeNeeded = false;
void FadeOutTail(int16_t* pcm, int frames) {
    if (frames <= 0) return;
    int n = frames < kSeamFadeFrames ? frames : kSeamFadeFrames;
    for (int i = 0; i < n; ++i) {
        const int f = frames - n + i;
        const double g = (double)(n - i) / (double)n;
        pcm[(size_t)f * kOutChannels + 0] = (int16_t)lrint(pcm[(size_t)f * kOutChannels + 0] * g);
        pcm[(size_t)f * kOutChannels + 1] = (int16_t)lrint(pcm[(size_t)f * kOutChannels + 1] * g);
    }
}
void FadeInHead(int16_t* pcm, int frames) {
    if (frames <= 0) return;
    int n = frames < kSeamFadeFrames ? frames : kSeamFadeFrames;
    for (int i = 0; i < n; ++i) {
        const double g = (double)(i + 1) / (double)n;
        pcm[(size_t)i * kOutChannels + 0] = (int16_t)lrint(pcm[(size_t)i * kOutChannels + 0] * g);
        pcm[(size_t)i * kOutChannels + 1] = (int16_t)lrint(pcm[(size_t)i * kOutChannels + 1] * g);
    }
}

// A3 水位收敛：高于高水位时按预算渐进削最旧的音频（每秒最多 1 ms 采样）。
// 只削减、不加缓冲；削峰期间播放时间轴是连续的（从头往前挪），不是丢一段。
void ApplyTrimIfNeeded() {
    // 0.3-06f 实测记录：prefill 期间也削峰（试过）会让水位被削到 prefill 阈值以下，
    // 反而制造 20+ 段欠载空窗（T1b9-v3：27 段、最长 28 s）。恢复为 prefill 期间不削。
    if (g_prefilling) {
        g_trimLastMs = NowMs();
        return;
    }
    const long long now = NowMs();
    if (g_trimLastMs == 0) g_trimLastMs = now;
    const long long dt = now - g_trimLastMs;
    if (dt > 0) {
        // 小数累加：老写法用整数除法，dt≈10 ms 时每次都算成 0，预算永远攒不出来。
        g_trimBudget += (double)dt / 1000.0 * g_trimRatePerSec;
        if (g_trimBudget > (double)kTrimBurstCap) g_trimBudget = (double)kTrimBurstCap;
        g_trimLastMs = now;
    }
    const int pending = PendingMs();
    if (pending <= g_trimHighWaterMs || g_trimBudget <= 0.0) return;
    long long want = (long long)(pending - g_trimTargetMs) * kOutRate / 1000;
    if ((double)want > g_trimBudget) want = (long long)g_trimBudget;
    if (want <= 0) return;
    const long long cut = TrimRing((int)want, FadeFramesForFrames(want));
    if (cut <= 0) return;
    g_trimBudget -= (double)cut;
    const long long cutMs = cut * 1000 / kOutRate;
    if (cutMs > 0) {
        g_trimMs.fetch_add(cutMs);
        // 0.3-06m：trim= 统一成「次数」。以前这里加的是毫秒，和 RingPush 路径的 +1 混在一起，
        // 导致历史 "trim=16/窗" 其实是 16 ms 而不是 16 次（docs 需按此重解）。
        g_winTrim.fetch_add(1);
        g_trimEvents.fetch_add(1);
    }
    NoteTrimApplied(cutMs);
    // 削一条日志，但限流：每秒最多一条，不然 48 samples/s 会把日志刷满。
    if (now - g_trimLogLastMs >= 1000) {
        g_trimLogLastMs = now;
        AEvPost(kEvTrim, cut, pending);
    }
}

// 把解码出来的一帧（任意 ffmpeg 采样格式）转成交织 s16 并进环形缓冲。
// 0.3-06m（第五版）：加"洞"识别——解出来的块在响的语境里突然几乎全零，
// 说明主机侧采集/编码这段给的是静音（不是我们填的零，也不是 libopus PLC）。
// 这种块打 hole 标签、按 clamp(量/8,4,12) ms 淡化入环，并把次数记进 ASTAT。
constexpr int kHoleSilentQ = 120;    // ≈ -49 dBFS：全零/数字静音的判定门限
constexpr int kHoleLoudQ = 2000;     // ≈ -24 dBFS：上一块够响才算"洞里突然静音"
int g_lastLoudMax = 0;

// 第七版（枫思批的 lookahead，常态零延迟）：
//   检测到洞的那一刻不写任何东西，把这块"暂存"下来（不入环、不填零、不重复），
//   等下一块真包到达，一次性写出一段"上一块尾巴按相位对齐后循环 → 等功率淡出 /
//   本块头部等功率淡入"的缝合块。整件事只产生一道接缝，且接缝两端都是连续波形。
//   没洞的时候这条路径一次都不走，prebuffer / target / resamp 时序完全不变。
bool g_holdPending = false;
int g_holdFrames = 0;                       // 已暂存的帧数（= 被洞占掉的时间）
constexpr int kHoldCapFrames = 480;         // 暂存上限 10ms：连洞超过它就兜底填时间轴
std::atomic<long long> g_lookaheadEvents{0};
int g_lastSpliceConsumed = 0;               // 缝合块已经用掉了真包头部的多少帧

void FlushHoldWithoutNext();

// 第七版：把暂存的洞和刚到手的真包缝成一块（长度 = 暂存帧数 + 本块帧数），然后写进环。
// 缝合块由两段构成：
//   1) 上一块的"乒乓镜像"淡出到 0 —— 顶上被洞占掉的那段时间；
//   2) 本块整块淡入 —— 结尾正好是真实最后一个样本，后一块接着写不会有台阶。
// 总帧数 = 洞帧数 + 本块帧数，等于真实经过的时间，环里不多不少，不制造水位突变。
void WriteHeldSplice(const int16_t* pcm, int n) {
    const int H = g_holdFrames;
    const int lastN = (int)(g_lastPcm.size() / kOutChannels);
    if (H <= 0 || lastN <= 0 || !pcm || n <= 0) {
        g_holdPending = false;
        g_holdFrames = 0;
        g_lastSpliceConsumed = 0;
        return;
    }
    const int total = H + n;
    std::vector<int16_t> ext((size_t)H * kOutChannels);
    std::vector<int16_t> out((size_t)total * kOutChannels);
    // 填充 = 上一块从末尾往回"乒乓"读：第一样本就是上一块最后那个样本，接缝无跳变。
    for (int i = 0; i < H; ++i) {
        const int s = smlpolicy::PingPongIndex(i, lastN);
        ext[(size_t)i * kOutChannels + 0] = g_lastPcm[(size_t)s * kOutChannels + 0];
        ext[(size_t)i * kOutChannels + 1] = g_lastPcm[(size_t)s * kOutChannels + 1];
    }
    smlpolicy::HoleBridge(ext.data(), pcm, H, n, kOutChannels, out.data());
    // 0.3-06u 06uD7b（必修）：淡入必须落在**真实音频**上。
    // 缝合块 = 洞段(H，伪造) + 真块(n)。之前整个缝合块绕过了 ApplyGainRamp，
    // 洞块暂存这条路一旦走到，淡入就完全没生效（H 段实测：静音结束第一块直接 -53 dBFS，阶跃），
    // 而 g_gainRemain 留着 960 没被消费，反而漏给了下一块真帧（制造一次莫名的 20 ms 低电平）。
    // 这里把斜坡只作用在 out 的后 n 个样本（真实块）。
    if (g_gainRemain > 0 && g_gainTarget >= 1.0) {
        ApplyGainRamp(out.data() + (size_t)H * kOutChannels, n);
    }
    const double head = (double)out[0] / 32768.0;
    AEvPost(kEvHoleBridge, total, g_curPktLen, (long long)g_curPktToc, 0, 0, 0,
            std::fabs(head - g_lastWritten));
    g_wtag[kWTagHole].fetch_add(1);
    g_winWtag[kWTagHole].fetch_add(1);
    RingPush(out.data(), total);
    g_prevWritten = (double)out[(size_t)(total - 2) * kOutChannels] / 32768.0;
    g_lastWritten = (double)out[(size_t)(total - 1) * kOutChannels] / 32768.0;
    g_lastSpliceConsumed = n;  // 本块整块都已经写进缝合块
    g_holdPending = false;
    g_holdFrames = 0;
}

// 连洞太久（暂存到上限还没等来真包）：不能再等了，用相位对齐的上一块把时间轴撑住，
// 尾巴按 clamp 规则淡出，避免环被抽干。这条路只在连续洞时走。
void FlushHoldWithoutNext() {
    const int H = g_holdFrames;
    const int lastN = (int)(g_lastPcm.size() / kOutChannels);
    if (H <= 0 || lastN <= 0) {
        g_holdPending = false;
        g_holdFrames = 0;
        return;
    }
    std::vector<int16_t> ext((size_t)H * kOutChannels);
    // 填充 = 上一块从末尾往回"乒乓"读：第一样本就是上一块最后那个样本，接缝无跳变。
    for (int i = 0; i < H; ++i) {
        const int s = smlpolicy::PingPongIndex(i, lastN);
        ext[(size_t)i * kOutChannels + 0] = g_lastPcm[(size_t)s * kOutChannels + 0];
        ext[(size_t)i * kOutChannels + 1] = g_lastPcm[(size_t)s * kOutChannels + 1];
    }
    RingWriteEx(ext.data(), H, kWTagHeld, false, true, true);
    g_holdPending = false;
    g_holdFrames = 0;
}

void PushFrame(const AVFrame* frame, int tag) {
    const int ch = frame->ch_layout.nb_channels;
    const int n = frame->nb_samples;
    if (ch != kOutChannels || n <= 0) return;
    std::vector<int16_t> pcm((size_t)n * kOutChannels);
    auto toS16 = [](float v) {
        const float clamped = v > 1.0f ? 1.0f : (v < -1.0f ? -1.0f : v);
        return (int16_t)lrintf(clamped * 32767.0f);
    };
    switch (frame->format) {
        case AV_SAMPLE_FMT_S16:
            std::memcpy(pcm.data(), frame->data[0], (size_t)n * kOutChannels * sizeof(int16_t));
            break;
        case AV_SAMPLE_FMT_S16P:
            for (int i = 0; i < n; ++i) {
                pcm[(size_t)i * 2 + 0] = ((const int16_t*)frame->data[0])[i];
                pcm[(size_t)i * 2 + 1] = ((const int16_t*)frame->data[1])[i];
            }
            break;
        case AV_SAMPLE_FMT_FLT:
            for (int i = 0; i < n * kOutChannels; ++i) pcm[i] = toS16(((const float*)frame->data[0])[i]);
            break;
        case AV_SAMPLE_FMT_FLTP:
            for (int i = 0; i < n; ++i) {
                pcm[(size_t)i * 2 + 0] = toS16(((const float*)frame->data[0])[i]);
                pcm[(size_t)i * 2 + 1] = toS16(((const float*)frame->data[1])[i]);
            }
            break;
        default:
            return;  // 没见过的格式：宁可不放，也不乱放
    }
    // 0.3-06u 口径：唯一时钟 = 距上一帧真实音频的时长。记账点选在「真帧到达」这一刻，
    // 不等落环：洞块暂存/缝合会推迟落环，用落环时刻记账会把缝合等待算成空档
    //（06uD5 实测：每窗 gap_real_max 恒 ≈920 ms，与注入无关，正是这条路径造成的）。
    if (tag == kWTagDecoded) {
        const long long arriveT = NowMs();
        if (g_lastGoodMs > 0 && arriveT > g_lastGoodMs) {
            const long long gap = arriveT - g_lastGoodMs;
            if (gap > g_winGapRealMax) g_winGapRealMax = gap;
            if (gap > g_gapRealMaxAll) g_gapRealMaxAll = gap;
            // 06uD8：缺口长度直方图（10 ms 桶）
            int bin = (int)(gap / 10);
            if (bin < 0) bin = 0;
            if (bin >= kRgapBins) bin = kRgapBins - 1;
            {
                std::lock_guard<std::mutex> lk(g_epMtx);
                g_winRgapHist[bin]++;
                if (gap <= 50) g_winRgapLe50++;
                // 06uD8：一轮失败到此结束，结算四段耗时
                if (g_epFirstFail > 0) {
                    const long long plcStart = (g_epPlcStart > 0) ? g_epPlcStart : g_epFirstFail;
                    g_winEpA.push_back(g_epFirstFail - g_epLastGood);
                    g_winEpB.push_back(plcStart - g_epFirstFail);
                    g_winEpC.push_back(arriveT - plcStart);
                    g_epFirstFail = 0;
                    g_epPlcStart = 0;
                }
            }
        }
        g_epLastGood = arriveT;
        g_lastGoodMs = arriveT;
        g_fillFrames = 0;
    }
    int maxAbs = 0;
    for (int i = 0; i < n * kOutChannels; ++i) {
        const int a = pcm[(size_t)i] < 0 ? -pcm[(size_t)i] : pcm[(size_t)i];
        if (a > maxAbs) maxAbs = a;
    }
    if (tag == kWTagDecoded && maxAbs < kHoleSilentQ && g_lastLoudMax > kHoleLoudQ) {
        // 第七版：洞块本身是近乎全零的，不要它的样本，也不要重复上一帧硬塞进时间轴。
        // 暂存这笔"欠账"，等下一块真包到达后一次性缝合（只留一道接缝）。
        g_holeEvents.fetch_add(1);
        if ((int)g_lastPcm.size() == n * kOutChannels) {
            g_holdPending = true;
            g_holdFrames += n;
            g_lookaheadEvents.fetch_add(1);
            AEvPost(kEvHoleHold, n, g_holdFrames, g_curPktLen, (long long)g_curPktToc);
            if (g_holdFrames >= kHoldCapFrames) FlushHoldWithoutNext();
            return;
        }
        tag = kWTagFallback;  // 没有可复用的上一帧：当兜底静音处理，两端淡化
    } else if (maxAbs >= kHoleLoudQ) {
        g_lastLoudMax = maxAbs;
    }
    if (tag == kWTagDecoded && g_holdPending) {
        // 真包回来了：先把它和暂存的洞缝在一起，再决定后面还剩多少要正常写。
        WriteHeldSplice(pcm.data(), n);
        if (n > g_lastSpliceConsumed) {
            ApplyGainRamp(pcm.data() + (size_t)g_lastSpliceConsumed * kOutChannels,
                          n - g_lastSpliceConsumed);
            RingWrite(pcm.data() + (size_t)g_lastSpliceConsumed * kOutChannels,
                      n - g_lastSpliceConsumed, kWTagDecoded);
        }
        g_lastPcm = pcm;
        g_lastSpliceConsumed = 0;
        return;
    }
    if (tag == kWTagDecoded) {
        g_lastPcm = pcm;  // 兜底重复只用真解出来的帧（时钟已在到达时刻记过）
    }
    ApplyGainRamp(pcm.data(), n);
    RingWrite(pcm.data(), n, tag);
}

// 0.3-06u：sendRet/recvRet 通过出参带出，供失败分支打点（不在本函数内打日志，避免热路径 printf）
bool DecodePacket(const char* data, int len, int* gotFrames, int tag,
                  int* sendRetOut = nullptr, int* recvRetOut = nullptr) {
    auto setRet = [&](int s, int rv) {
        if (sendRetOut) *sendRetOut = s;
        if (recvRetOut) *recvRetOut = rv;
    };
    if (!g_dec) {
        setRet(0, 0);
        return false;
    }
    // 0.3-06u 修法①：丢包占位（len<=0）不再交给解码器。
    // 送 NULL 在 libavcodec 里是「排空/结束（drain）」语义，解码器一进终态，后续每个真包
    // 都返回 AVERROR_EOF（06uD3 实测 404 条），要等 flush 才恢复 —— 2 s 静音就是这么来的。
    // PLC 改由调用方按缺失长度做（重复上一帧 / 一次静音），解码器完全不参与。
    if (len <= 0) {
        setRet(0, 0);
        if (gotFrames) *gotFrames = 0;
        return false;
    }
    // 记下这一包的长度与 TOC 首字节：opus 的 DTX/静音包通常只有 1–3 字节，
    // 正常 660 Hz 音频包远大于此。用来区分"主机真发了近静音包"还是"我们自己填的"。
    g_curPktLen = len;
    g_curPktToc = (len > 0) ? (unsigned char)data[0] : 0;
    AVPacket* pkt = av_packet_alloc();
    if (!pkt) {
        setRet(0, 0);
        return false;
    }
    if (av_new_packet(pkt, len) != 0) {
        av_packet_free(&pkt);
        setRet(0, 0);
        return false;
    }
    std::memcpy(pkt->data, data, (size_t)len);
    int sendRet = avcodec_send_packet(g_dec, pkt);
    if (sendRet == AVERROR_EOF) {
        // 兜底②（不是主修）：解码器已经在终态时当场 flush —— flush 顺带丢掉未取出的旧帧 ——
        // 再把当前包重发一次。只发一次、不进循环：循环重发会把同一包解两遍，变成重复段。
        g_eofCount.fetch_add(1);
        g_eofFlush.fetch_add(1);
        avcodec_flush_buffers(g_dec);
        sendRet = avcodec_send_packet(g_dec, pkt);
    }
    if (sendRet != 0 && sendRet != AVERROR(EAGAIN)) {
        av_packet_free(&pkt);
        setRet(sendRet, 0);
        if (gotFrames) *gotFrames = 0;
        return false;
    }

    AVFrame* frame = av_frame_alloc();
    if (!frame) {
        av_packet_free(&pkt);
        setRet(sendRet, 0);
        return false;
    }
    int frames = 0;
    int lastRecv = AVERROR(EAGAIN);
    bool eofRetried = false;
    while (true) {
        const int ret = avcodec_receive_frame(g_dec, frame);
        lastRecv = ret;
        if (ret == AVERROR(EAGAIN)) break;
        if (ret == AVERROR_EOF) {
            // 接收侧也进了终态：同一条兜底，flush 后把当前包再送一次（只一次）。
            g_eofCount.fetch_add(1);
            if (!eofRetried) {
                eofRetried = true;
                g_eofFlush.fetch_add(1);
                avcodec_flush_buffers(g_dec);
                const int r2 = avcodec_send_packet(g_dec, pkt);
                lastRecv = r2;
                if (r2 == 0 || r2 == AVERROR(EAGAIN)) continue;
            }
            break;
        }
        if (ret != 0) break;
        PushFrame(frame, tag);
        frames++;
        av_frame_unref(frame);
    }
    av_frame_free(&frame);
    av_packet_free(&pkt);
    setRet(sendRet, lastRecv);
    if (gotFrames) *gotFrames = frames;
    return frames > 0;
}

void PushHeldFrame() {
    if (g_lastPcm.empty()) return;
    std::vector<int16_t> pcm = g_lastPcm;
    const int n = (int)(pcm.size() / kOutChannels);
    ApplyGainRamp(pcm.data(), n);
    RingWrite(pcm.data(), n, kWTagHeld);
    g_winFillHeld.fetch_add(n);  // 0.3-06u 硬验收③：时间轴守恒用（按帧计，不按次数）
}

// 0.3-06e E2：兜底到「缺失超过 T_repeat」之后不再重复同一帧，改用静音占住时间轴
// （仍在淡出斜坡里推进增益，听感是收音，不是断电）。
void PushSilentFrame(int frames) {
    if (frames <= 0) return;
    std::vector<int16_t> pcm((size_t)frames * kOutChannels, 0);
    if (g_cnOn && g_cnAmp > 0.0) {
        // 0.3-06u 06uD7b：静音体填舒适噪声（-60 dBFS 白噪，xorshift32）。
        // 注意：这时的 g_outGain 已经是 0（淡出已完成），若再乘一次增益会把底噪乘没，
        // 所以底噪段只在斜坡未走完时才乘增益。
        for (int i = 0; i < frames; ++i) {
            g_cnState ^= g_cnState << 13; g_cnState ^= g_cnState >> 17; g_cnState ^= g_cnState << 5;
            const int r = (int)((g_cnState >> 16) & 0xFFFF) - 32768;   // -32768..32767
            const int16_t s = (int16_t)((double)r * g_cnAmp / 32768.0);
            pcm[(size_t)i * kOutChannels + 0] = s;
            pcm[(size_t)i * kOutChannels + 1] = s;                     // 两声道同一底噪，居中不飘
        }
        if (g_gainRemain > 0) ApplyGainRamp(pcm.data(), frames);
    } else {
        ApplyGainRamp(pcm.data(), frames);
    }
    RingWrite(pcm.data(), frames, kWTagFallback);
    g_winFillSilent.fetch_add(frames);  // 0.3-06u 硬验收③：时间轴守恒用（按帧计）
}

// 0.3-06u 06uD10（只记账）：结算一次"纯复制 episode"的长度（ms）。
//   调用点：真声回来时（复制预算清零处）与每窗出窗时（把还没结算的那次也记上）。
//   长度口径 = 这串连续复制一共写进去多少样本 ÷ 采样率；不含淡出占位与静音，
//   所以它一定 ≤ kRepeatHardSamples(960) + 一次复制（240）—— 与"单次残留 ≤20 ms"分开看。
void CloseRepeatEpisode() {
    if (g_repEpSamples <= 0) return;
    const long long ms = g_repEpSamples * 1000 / kOutRate;
    g_repEpSamples = 0;
    {
        std::lock_guard<std::mutex> lk(g_repMtx);
        g_winRepMs.push_back(ms);
    }
    long long cur = g_repMaxMsAll.load();
    while (ms > cur && !g_repMaxMsAll.compare_exchange_weak(cur, ms)) {
    }
}

// 0.3-06e E2 → 0.3-06u 修法①：所有兜底的唯一出口。
//   唯一时钟：距上一帧真实音频多久（g_lastGoodMs）。包时钟、失败次数一律不作判据。
//   缺失 ≤ kRepeatMaxMs：重复上一帧撑住时间轴；
//   缺失 > kRepeatMaxMs：起一条淡出斜坡（只起一次），再按「实际缺失长度 − T_repeat」补静音，
//   但**分块补**（kFillChunkMs 一块，块间重新评估），200 ms 只是单次调用上限，不是填满目标。
//   缺失长度只由实际缺口决定，kStallWindowMs 之类窗口常量不参与长度计算（06u ④）。
// 返回本次补进去的帧数（打点用）。
int PushFallback() {
    const long long now = NowMs();
    const long long base = (g_lastGoodMs > 0 && g_lastGoodMs <= now) ? g_lastGoodMs : 0;
    const long long missing = base > 0 ? (now - base) : 0;  // 还没出过声 = 不算缺失
    g_heldStreak++;
    // 0.3-06u 06uD9：复制帧硬上限。缺 20 ms 而放行到 50 ms，等于把 5 ms 的同一段波形循环十次
    // （200 Hz 线谱）；这里三重闸门，任一不满足就立刻转渐变静音：缺失 ≤T_repeat、缺失 ≤kRepeatHardMs、已复制帧数 <kRepeatMaxFrames。
    const bool repeatAllowed = (missing <= g_repeatMaxMs) && (missing <= kRepeatHardMs) &&
                               (g_repeatFrames < kRepeatMaxCopies);
    if (repeatAllowed) {
        PushHeldFrame();
        g_repeatFrames++;
        g_repEpSamples += (g_frameSamples > 0 ? g_frameSamples : 240);   // 06uD10：记账
        return g_frameSamples > 0 ? g_frameSamples : 240;
    }
    if (!g_fadeActive) {
        // 从「重复帧」切到「静音」的那一下必须有淡出，否则重复帧硬切零是「咔」。
        g_fadeActive = true;
        g_fillFrames = 0;
        if (g_epPlcStart == 0) g_epPlcStart = NowMs();   // 06uD8：恢复延迟四段的 b/c 分界
        StartGainRamp(0.0);
        g_fades.fetch_add(1);
        g_winFade.fetch_add(1);
        AEvPost(kEvFadeOut, g_heldStreak, g_repeatMaxMs);
    }
    // 0.3-06u 06uD7（渐变静音）：淡出斜坡必须走**有声内容**。
    // 旧实现里紧接着写的是数字零，ApplyGainRamp 乘在零上等于没淡出，听感是"一刀切断"
    // （C 段实测可辨的断感，正是这条）。这里让斜坡期的每个缺失包都用「上一帧」占位，
    // 斜坡走完（≤kFadeMs）再进静音。
    // 关键：**一次调用只写一帧**，不预支后续包的时间轴 —— 06uD7 首版曾在这里一次写满
    // 斜坡（4 帧 / 1 包），守恒当场算出 delta=-720（多写 3 帧）并判 LEAK。
    // g_fadeOnSilence=true 是旧行为开关，只用于 G vs C 同条件对比（私有诊断构建）。
    if (!g_fadeOnSilence && g_gainRemain > 0 && !g_lastPcm.empty()) {
        PushHeldFrame();   // 记 held（不记 silent），时间轴按一次调用一帧推进
        // 斜坡占位也要计入 g_fillFrames：静音预算按 (缺失 − T_repeat) 算，
        // 斜坡这几帧已经用有声内容占了时间轴，不扣掉就会重复填（首版 -720、修正版 -1200 皆此故）。
        const int fsRamp = g_frameSamples > 0 ? g_frameSamples : 240;
        g_fillFrames += fsRamp;
        return fsRamp;
    }
    const int fs = g_frameSamples > 0 ? g_frameSamples : 240;
    const long long capFrames = kFillCapMs * kOutRate / 1000;
    const int chunkFrames = kFillChunkMs * kOutRate / 1000;
    long long written = 0;
    while (written < capFrames) {
        // 块间重新评估：真音频已经回来了就不再补。同一线程下这条通常不变，
        // 但它是不变量（不是优化），防"一次填满 200 ms"把回流的真声埋在静音里。
        if (g_lastGoodMs > base && base > 0) break;
        const long long now2 = NowMs();
        const long long missing2 = (base > 0 && now2 > base) ? (now2 - base) : missing;
        const long long want = (missing2 - g_repeatMaxMs) * kOutRate / 1000 - g_fillFrames - written;
        if (want <= 0) break;
        long long chunk = want < chunkFrames ? want : chunkFrames;
        if (chunk > capFrames - written) chunk = capFrames - written;
        chunk = chunk / fs * fs;                       // 整帧对齐
        if (chunk < fs) chunk = fs;                    // 至少一帧，时间轴不许停
        PushSilentFrame((int)chunk);
        written += chunk;
        if (chunk < chunkFrames) break;                // 缺口已补完，剩下的交给下一包
    }
    if (written == 0) {                                // 极端情况保时间轴：只补一帧
        PushSilentFrame(fs);
        written = fs;
    }
    g_fillFrames += written;
    return (int)written;
}

bool InitDecoder(const _OPUS_MULTISTREAM_CONFIGURATION* cfg) {
    const auto* c = reinterpret_cast<const OPUS_MULTISTREAM_CONFIGURATION*>(cfg);
    if (c->sampleRate != kOutRate) {
        std::printf("AUDIO init failed: 主机给的采样率 %d，本卡只做 %d\n", c->sampleRate, kOutRate);
        return false;
    }
    if (c->channelCount != kOutChannels) {
        std::printf("AUDIO init failed: 主机给 %d 声道，本卡只做立体声（5.1 在 0.3-06b）\n",
                    c->channelCount);
        return false;
    }
    if (c->samplesPerFrame > 0) g_frameSamples = c->samplesPerFrame;
    g_cfgRate = c->sampleRate;
    g_cfgChannels = c->channelCount;

    const AVCodec* codec = avcodec_find_decoder_by_name("libopus");
    if (!codec) codec = avcodec_find_decoder(AV_CODEC_ID_OPUS);
    if (!codec) {
        std::printf("AUDIO init failed: FFmpeg 里没有 opus 解码器\n");
        return false;
    }
    g_dec = avcodec_alloc_context3(codec);
    if (!g_dec) {
        std::printf("AUDIO init failed: avcodec_alloc_context3 失败\n");
        return false;
    }
    g_dec->sample_rate = c->sampleRate;
    av_channel_layout_default(&g_dec->ch_layout, c->channelCount);
    if (avcodec_open2(g_dec, codec, nullptr) != 0) {
        std::printf("AUDIO init failed: avcodec_open2(%s) 失败\n", codec->name);
        avcodec_free_context(&g_dec);
        return false;
    }
    std::printf("AUDIO decoder: %s, %d Hz, %d ch, %d samples/frame (%d ms)\n", codec->name,
                c->sampleRate, c->channelCount, g_frameSamples,
                g_frameSamples * 1000 / c->sampleRate);
    return true;
}

// A1 第二步：销毁并重建解码上下文（沿用初始化时的采样率/声道/帧长），
// 只碰解码器，不动 WASAPI 设备，避免"修解码把声卡也重建一遍"。
bool ReopenDecoder() {
    if (g_dec) avcodec_free_context(&g_dec);
    const AVCodec* codec = avcodec_find_decoder_by_name("libopus");
    if (!codec) codec = avcodec_find_decoder(AV_CODEC_ID_OPUS);
    if (!codec) return false;
    g_dec = avcodec_alloc_context3(codec);
    if (!g_dec) return false;
    g_dec->sample_rate = g_cfgRate;
    av_channel_layout_default(&g_dec->ch_layout, g_cfgChannels);
    if (avcodec_open2(g_dec, codec, nullptr) != 0) {
        avcodec_free_context(&g_dec);
        return false;
    }
    return true;
}

// A1/A2：解码停摆处理。第一次先 flush（便宜，不重置设备），flush 还救不回来就重建。
void HandleStall(const char* why, long long packets, long long sinceMs) {
    g_stall.fetch_add(1);
    g_winStall.fetch_add(1);
    AEvPost(kEvStall, packets, sinceMs, g_flushed ? 1 : 0);
    if (g_flushed) {
        g_reopen.fetch_add(1);
        g_winReopen.fetch_add(1);
        if (ReopenDecoder()) {
            AEvPost(kEvReopenOk);
            g_reopenPending = true;
        } else {
            AEvPost(kEvReopenFail);
        }
    } else {
        if (g_dec) avcodec_flush_buffers(g_dec);
        g_flushed = true;
    }
    g_failStreak = 0;
    g_failStartMs = 0;
    g_heldStreak = 0;
    g_lastGoodMs = 0;   // 0.3-06u：重建/清帧后没有"上一帧真声"可作基准
    g_fillFrames = 0;
    g_lastPcm.clear();  // 不再拿"上一次成功帧"冒充声音
    std::fflush(stdout);
}

bool InitWasapi() {    const HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (co == S_OK || co == S_FALSE) g_comInit = true;

    IMMDeviceEnumerator* enumr = nullptr;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                __uuidof(IMMDeviceEnumerator), (void**)&enumr))) {
        std::printf("AUDIO init failed: 拿不到 MMDeviceEnumerator\n");
        return false;
    }
    IMMDevice* dev = nullptr;
    const HRESULT devRet = enumr->GetDefaultAudioEndpoint(eRender, eConsole, &dev);
    enumr->Release();
    if (FAILED(devRet) || !dev) {
        std::printf("AUDIO init failed: 没有默认播放设备（HRESULT 0x%08lx）\n", (unsigned long)devRet);
        return false;
    }

    {
        IPropertyStore* props = nullptr;
        if (SUCCEEDED(dev->OpenPropertyStore(STGM_READ, &props)) && props) {
            PROPVARIANT v;
            PropVariantInit(&v);
            if (SUCCEEDED(props->GetValue(kFriendlyName, &v)) && v.pwszVal) {
                g_devName = v.pwszVal;
            }
            PropVariantClear(&v);
            props->Release();
        }
    }
    if (g_devName.empty()) g_devName = L"(默认输出设备)";

    if (FAILED(dev->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, (void**)&g_client))) {
        std::printf("AUDIO init failed: IAudioClient 激活失败\n");
        dev->Release();
        return false;
    }
    dev->Release();

    // 共享模式 + 自动转换：不独占声卡，也不为了「设备混音格式」去引 swresample。
    WAVEFORMATEX fmt{};
    fmt.wFormatTag = WAVE_FORMAT_PCM;
    fmt.nChannels = (WORD)kOutChannels;
    fmt.nSamplesPerSec = kOutRate;
    fmt.wBitsPerSample = 16;
    fmt.nBlockAlign = (WORD)(fmt.nChannels * fmt.wBitsPerSample / 8);
    fmt.nAvgBytesPerSec = fmt.nSamplesPerSec * fmt.nBlockAlign;
    fmt.cbSize = 0;

    const DWORD flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    // 100 ms 引擎缓冲；真正的抖动缓冲在环形队列里，这里只是让声卡不被抽干。
    const HRESULT initRet = g_client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 1000000, 0, &fmt,
                                                nullptr);
    if (FAILED(initRet)) {
        std::printf("AUDIO init failed: IAudioClient::Initialize 失败（HRESULT 0x%08lx）\n",
                    (unsigned long)initRet);
        return false;
    }
    if (FAILED(g_client->GetBufferSize(&g_bufferFrames))) {
        std::printf("AUDIO init failed: GetBufferSize 失败\n");
        return false;
    }
    // G1：记录设备真实混音格式（AUTOCONVERTPCM 会把我们送的 48k 转到这个采样率上）。
    {
        WAVEFORMATEX* mix = nullptr;
        if (SUCCEEDED(g_client->GetMixFormat(&mix)) && mix) {
            std::printf("AUDIO mix format: %u Hz, %u ch, %u bits%s\n", mix->nSamplesPerSec,
                        mix->nChannels, mix->wBitsPerSample,
                        mix->nSamplesPerSec == (unsigned)kOutRate ? "（与送出一致，无转换）"
                                                                  : "（Windows 在此做重采样）");
            std::fflush(stdout);
            CoTaskMemFree(mix);
        }
    }
    if (FAILED(g_client->GetService(__uuidof(IAudioRenderClient), (void**)&g_render))) {
        std::printf("AUDIO init failed: 拿不到 IAudioRenderClient\n");
        return false;
    }
    g_event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!g_event || FAILED(g_client->SetEventHandle(g_event))) {
        std::printf("AUDIO init failed: 事件句柄设置失败（改用轮询）\n");
        if (g_event) {
            CloseHandle(g_event);
            g_event = nullptr;
        }
        // 没有事件也能跑：播放线程退化成 10 ms 轮询，行为一致。
    }
    std::printf("AUDIO device: %s (shared, %u frames / %d ms engine buffer)\n",
                Narrow(g_devName).c_str(), g_bufferFrames, 100);
    return true;
}

// 0.3-06e E3：抖动缓冲自适应。只改「起播/重填阈值」，不改 kRingCapMs（上限仍是 200）。
//   有抖动（最近 200 ms 内出过 PLC/丢包/欠载）：每 200 ms 最多 +5 ms，逐级顶到 200 ms。
//   连续 10 s 干净：每 10 s 回落 5 ms，回 60 ms 停。
void UpdateJbuf(long long now) {
    const long long lastStress = g_lastStressMs.load(std::memory_order_relaxed);
    if (now - lastStress < kJbufRiseIntervalMs) {
        if (g_lastRiseMs == 0) g_lastRiseMs = now;
        if (now - g_lastRiseMs >= kJbufRiseIntervalMs && g_jbufTargetMs < kJbufMaxMs) {
            g_jbufTargetMs += kJbufStepMs;
            if (g_jbufTargetMs > kJbufMaxMs) g_jbufTargetMs = kJbufMaxMs;
            if (g_jbufTargetMs > g_jbufPeakMs) g_jbufPeakMs = g_jbufTargetMs;
            g_lastRiseMs = now;
        }
        g_lastDecayMs = now;
        return;
    }
    if (now - lastStress < kJbufQuietMs) {
        g_lastDecayMs = now;  // 安静观察期还没满 10 s：不回退
        return;
    }
    if (g_jbufTargetMs <= kJbufMinMs) return;
    if (g_lastDecayMs == 0) g_lastDecayMs = now;
    if (now - g_lastDecayMs >= kJbufDecayIntervalMs) {
        g_jbufTargetMs -= kJbufStepMs;
        if (g_jbufTargetMs < kJbufMinMs) g_jbufTargetMs = kJbufMinMs;
        g_lastDecayMs = now;
    }
}

void RenderLoop() {
    while (!g_stop.load(std::memory_order_relaxed)) {
        if (g_event) {
            WaitForSingleObject(g_event, 100);
        } else {
            Sleep(10);
        }
        if (g_stop.load()) break;

        UINT32 pad = 0;
        if (FAILED(g_client->GetCurrentPadding(&pad))) break;
        const UINT32 avail = g_bufferFrames > pad ? g_bufferFrames - pad : 0;
        // K2：渲染侧节奏。两次进入回调的间隔 >100 ms 单独计数，最大值进 ASTAT 的 rgap。
        {
            const long long now = NowMs();
            const long long last = g_lastRenderMs.exchange(now);
            if (last > 0) {
                const long long d = now - last;
                if (d > g_winRenderGapMax.load()) g_winRenderGapMax.store(d);
                if (d > 100) g_winRenderGapN100.fetch_add(1);
            }
        }
        if (avail == 0) {
            sml::AudioPrintStatsIfDue();
            continue;
        }

        BYTE* buf = nullptr;
        if (FAILED(g_render->GetBuffer(avail, &buf))) break;

        ApplyTrimIfNeeded();  // A3：高于高水位时按预算渐进削，不一次丢一大段

        UpdateJbuf(NowMs());  // E3：起播/重填阈值随抖动自适应（上限仍是 kRingCapMs）
        const int ringMs = RingMs();
        int filled = 0;
        if (g_prefilling) {
            if (ringMs >= g_jbufTargetMs) {
                g_prefilling = false;
            }
        }
        if (!g_prefilling) {
            // G2：先按水位闭环更新比例，再把输出暂存补够（多留 10 ms），最后从暂存里取满这一回调。
            UpdateResamp(NowMs());
            RefillStage((int)avail + kStageKeepFrames);
            filled = StagePop((int16_t*)buf, (int)avail);
            if (filled > 0 && g_resumeFadeNeeded) {
                FadeInHead((int16_t*)buf, filled);  // 0.3-06m：恢复放音先淡入 4 ms，别硬起
                g_resumeFadeNeeded = false;
            }
            if (filled < (int)avail) {
                // 欠载：剩下的补静音，然后回到预缓冲，等够 jbuf 目标再继续。
                // 口径是「宁多一点延迟」，所以不加速、不跳帧。
                FadeOutTail((int16_t*)buf, filled);  // 0.3-06m：补静音前先淡出 4 ms，消接缝台阶
                g_resumeFadeNeeded = true;
                std::memset(buf + (size_t)filled * kOutChannels * sizeof(int16_t), 0,
                            (size_t)((int)avail - filled) * kOutChannels * sizeof(int16_t));
                // E3：缓冲真空先认「抖动」，逐级加目标；只有已经顶到 200 ms 上限还空，
                // 才算真的重新对齐一次——不许一空就 realign。
                g_underruns.fetch_add(1);
                // 0.3-06o：und 分因（口径写死在 docs）。规则：本次欠载距「最近一次真削」
                // ≤1000 ms → und_trim（刚削完就干，是削过头）；否则 → und_pgap
                // （环被收包空档抽干）。1 s 的量级依据：trim 后环从目标水位重新长回
                // jbuf 目标只要 60–120 ms，超过 1 s 就不再能归因到那一次削。
                {
                    const long long undNow = NowMs();
                    const long long lastTrimMs2 = g_lastTrimEventMs.load();
                    if (lastTrimMs2 > 0 && undNow - lastTrimMs2 <= 1000) {
                        g_winUndTrim.fetch_add(1);
                    } else {
                        g_winUndPgap.fetch_add(1);
                    }
                }
                MarkStress();
                if (g_jbufTargetMs >= kJbufMaxMs) {
                    g_realigns.fetch_add(1);
                    g_winRealigns.fetch_add(1);
                }
                g_prefilling = true;
            }
        } else {
            std::memset(buf, 0, (size_t)avail * kOutChannels * sizeof(int16_t));
            g_resumeFadeNeeded = true;  // 0.3-06m：预缓冲期间打的静音，恢复时一律淡入
        }
        DetectPhaseJump((const int16_t*)buf, (int)avail);
        // 0.11-E 卡6：本机静音（audiosink 0）时解码/环缓冲/预缓冲节奏全部照旧，只把这一回调交给声卡的数据清零；
        // 设备不关、解码不停，开关打开后下一次回调立刻恢复出声。
        const bool sinkOn = sml::AudioSinkEnabled();
        if (!sinkOn) {
            std::memset(buf, 0, (size_t)avail * kOutChannels * sizeof(int16_t));
        }
        g_render->ReleaseBuffer(avail, 0);
        // K0：第一次真的把「非预缓冲补的静音」写进声卡的时刻，就是第一声。
        if (filled > 0 && sinkOn) {
            long long expect = -1;
            g_firstOutMs.compare_exchange_strong(expect, NowMs() - g_audioStartMs);
        }
        // G1：真正交给声卡的帧数（含预缓冲期间补的静音），这就是设备时钟的刻度。
        if (g_dumpF) {
            std::fwrite(buf, sizeof(int16_t) * kOutChannels, (size_t)avail, g_dumpF);
        }
        g_winOutFrames.fetch_add((long long)avail);
        g_outFrames.fetch_add((long long)avail);
        BufSample();
        sml::AudioPrintStatsIfDue();
    }
}

}  // namespace

namespace sml {
namespace legacy {

int AudioInit(int audioConfiguration, const _OPUS_MULTISTREAM_CONFIGURATION* opusConfig) {
    if (audioConfiguration == 0) {
        // 正常不会走到这里（库侧已跳过音频通路），留着当双保险。
        std::printf("AUDIO: audioConfiguration=0，不初始化渲染器\n");
        return 0;
    }
    if (!opusConfig) {
        std::printf("AUDIO init failed: opusConfig 为空\n");
        return -1;
    }
    AudioCleanup();
    AEvInitOnce();  // 0.3-06o：按 SML_AWRITE_MODE 起三档日志（async 在这里起落盘线程）

    if (!InitDecoder(opusConfig)) return -1;
    if (!InitWasapi()) {
        avcodec_free_context(&g_dec);
        return -1;
    }
    {
        std::lock_guard<std::mutex> lk(g_ringMtx);
        g_ring.assign((size_t)kRingCapFrames * kOutChannels, 0);
        g_ringHead = 0;
        g_ringCount = 0;
    }
    g_lastPcm.clear();
    g_bytes.store(0);
    g_plc.store(0);
    g_decFrames.store(0);
    g_drops.store(0);
    g_realigns.store(0);
    g_stall.store(0);
    g_reopen.store(0);
    g_trimMs.store(0);
    g_failStreak = 0;
    g_failStartMs = 0;
    g_heldStreak = 0;
    g_decFailSeq = 0;         // 0.3-06u 打点状态复位
    g_prevCalledDecode = -1;
    g_pktSeq = 0;
    g_flushed = false;
    g_reopenPending = false;
    g_trimBudget = 0;
    g_trimLastMs = 0;
    // 0.3-06e E2/E3 状态复位
    g_jbufTargetMs = kJbufMinMs;
    g_jbufPeakMs = kJbufMinMs;
    g_lastStressMs.store(0);
    g_lastRiseMs = 0;
    g_lastDecayMs = 0;
    g_outGain = 1.0;
    g_gainTarget = 1.0;
    g_gainStep = 0.0;
    g_gainRemain = 0;
    g_fadeActive = false;
    g_fades.store(0);
    g_audioStartMs = NowMs();
    // 0.3-06s 第 0 步：解析丢包注入开关（仅诊断构建注册到库里；release 打拒绝行）
    LossInjectInitOnce();
    RepeatMaxInitOnce();
    g_injDrops.store(0);
    g_winInjDrops.store(0);
    g_winRcv.store(0);
    g_winAudits.store(0);
    g_auditsTotal.store(0);
    g_firstPktMs.store(-1);
    g_firstOutMs.store(-1);
    g_devReadyMs.store(-1);
    g_lastRenderMs.store(0);
    g_winRenderGapMax.store(0);
    g_winRenderGapN100.store(0);
    g_winPushDurMax.store(0);
    {
        char envbuf[8] = {0};
        g_stallTest = GetEnvironmentVariableA("SML_AUDIO_STALL_TEST", envbuf, sizeof(envbuf)) > 0 &&
                      envbuf[0] == '1';
        if (g_stallTest) {
            std::printf("AUDIO: stall fault injection enabled（%lld s 起人为让 %lld ms 的包解码失败）\n",
                        kStallTestStartMs / 1000, kStallTestDurMs);
        }
    }
    {
        // C1 取证开关，只影响削采样怎么做/做多频繁，不改缓冲上限也不关掉削峰。
        char envbuf[8] = {0};
        g_trimRaw = GetEnvironmentVariableA("SML_AUDIO_TRIM_RAW", envbuf, sizeof(envbuf)) > 0 &&
                    envbuf[0] == '1';
        envbuf[0] = 0;
        g_trimStress = GetEnvironmentVariableA("SML_AUDIO_TRIM_TEST", envbuf, sizeof(envbuf)) > 0 &&
                       envbuf[0] == '1';
        g_trimHighWaterMs = g_trimStress ? 90 : kHighWaterMs;
        g_trimTargetMs = g_trimStress ? 75 : kTrimTargetMs;
        g_trimRatePerSec = g_trimStress ? (double)(kOutRate / 50) /* 20 ms/s */ : (double)kTrimSamplesPerSec;
        if (g_trimStress) {
            std::printf("AUDIO: trim stress mode enabled（high=%d ms, target=%d ms, rate=%.0f samples/s, raw=%d）\n",
                        g_trimHighWaterMs, g_trimTargetMs, g_trimRatePerSec, g_trimRaw ? 1 : 0);
        } else if (g_trimRaw) {
            std::printf("AUDIO: trim raw mode enabled（裸删，用于 A/B 对比）\n");
        }
        g_trimLogLastMs = 0;
    }
    {
        g_winBytes.store(0);
        g_winPlc.store(0);
        g_winDec.store(0);
        g_winDrops.store(0);
        g_winRealigns.store(0);
        g_winStall.store(0);
        g_winReopen.store(0);
        g_winTrim.store(0);
        g_winTrimMs.store(0);
        g_winRimaxMs.store(0);
        g_winRingBeforeMax.store(-1);
        g_winPhaseJumps.store(0);
        g_winPjMax.store(0);
        g_winInserts.store(0);
        for (int i = 0; i < kWTagCount; ++i) g_winWtag[i].store(0);  // 0.3-06m 第五版：入环来源计数
        g_pjPrev = 0.0;
        g_pjSlopeEma = 0.0;
        g_winFade.store(0);
        g_winInFrames.store(0);
        g_winOutFrames.store(0);
        g_winTrimFrames.store(0);
        std::lock_guard<std::mutex> lk(g_winMtx);
        g_winBufMin = g_winBufMax = -1;
        g_winRingMax = -1;
        g_winPktGapMax.store(0);
        g_lastPushMs.store(0);
        g_gapHistN.store(0);
        g_gapMax.store(0);
        g_gapN100.store(0);
        g_firstPktWall.store(0);
        g_winBufSum = g_winBufN = 0;
        g_winStartMs = NowMs();
        g_winPktLast = g_winLostLast = 0;
    }
    g_prefilling = true;
    g_stop.store(false);
    // G2：重采样上下文在 AudioInit 里建一次，跨回调复用；建不出来就说明这条通路不能用。
    if (!InitResampler()) return -1;
    g_active.store(true);
    return 0;
}

void AudioStart() {
    if (!g_active.load() || g_thread.joinable()) return;
    if (FAILED(g_client->Start())) {
        std::printf("AUDIO start failed: IAudioClient::Start 失败\n");
        return;
    }
    if (const char* dp = std::getenv("SML_AUDIO_DUMP")) {
        g_dumpF = std::fopen(dp, "wb");
        if (g_dumpF) std::printf("AUDIO dump: %s（写声卡 PCM 原样落盘）\n", dp);
    }
    g_thread = std::thread(RenderLoop);
    g_devReadyMs.store(NowMs() - g_audioStartMs);
    std::printf("AUDIO stream started（共享模式，目标缓冲 %d ms，上限 %d ms，就绪于 t+%lld ms）\n",
                kPrebufferMs, kRingCapMs, g_devReadyMs.load());
}

void AudioStop() {
    if (!g_active.load()) return;
    g_stop.store(true);
    if (g_event) SetEvent(g_event);
    if (g_thread.joinable()) g_thread.join();
    if (g_client) g_client->Stop();
}

void AudioCleanup() {
    AudioStop();
    g_active.store(false);
    if (g_render) {
        g_render->Release();
        g_render = nullptr;
    }
    if (g_client) {
        g_client->Release();
        g_client = nullptr;
    }
    if (g_event) {
        CloseHandle(g_event);
        g_event = nullptr;
    }
    if (g_comInit) {
        CoUninitialize();
        g_comInit = false;
    }
    if (g_dec) avcodec_free_context(&g_dec);
    if (g_swr) swr_free(&g_swr);
    ResetStage();
    g_stage.clear();
    {
        std::lock_guard<std::mutex> lk(g_ringMtx);
        g_ring.clear();
        g_ringHead = 0;
        g_ringCount = 0;
    }
    g_lastPcm.clear();
    if (g_dumpF) {
        std::fclose(g_dumpF);
        g_dumpF = nullptr;
    }
    AEvShutdown();  // 0.3-06o：async 档收尾——排空队列、落盘、join
}

void AudioPush(char* data, int len) {
    if (!g_active.load() || !g_dec) return;
    const long long now = NowMs();
    const long long pushT0 = now;
    // 0.3-06r：真正推进解码器的数据包计数（一致性断言用；PLC 占位 len<=0 不计）
    if (len > 0) {
        g_winRcv.fetch_add(1);
        g_pktSeq++;   // 0.3-06u 打点：全轮到达包序号（含被注入丢掉的包）
    }
    if (len > 0 && g_firstPktMs.load() < 0) {
        long long expect = -1;
        g_firstPktMs.compare_exchange_strong(expect, now - g_audioStartMs);
        g_firstPktWall.store(WallMs());
    }
    ApplyTrimIfNeeded();  // A3：进水端也看一眼水位，别等环形缓冲被突发撑满才削

    if (len <= 0) {
        // 0.3-06u 06uD8：这一轮缺失的起点（恢复延迟四段的 a 段终点）。
        // 注：丢包走的是这条 len<=0 路（不解码），不走下面的解码失败分支，两处都要记。
        if (g_epFirstFail == 0 && g_lastGoodMs > 0 && now > g_lastGoodMs) g_epFirstFail = now;
        // 0.3-06u 修法①：丢包占位不再叫解码器做 PLC（送 NULL = drain，会把解码器推成终态）。
        // 缺失长度就地补：≤ T_repeat 重复上一帧，> T_repeat 一次静音 + 单次淡入。
        const int filled = PushFallback();
        // 唯一时钟：距上一帧真实音频（GAP 口径与 AGAP 行同一个量）
        const long long missing = (g_lastGoodMs > 0 && now > g_lastGoodMs) ? (now - g_lastGoodMs) : 0;
        AEvPost(kEvPlcFill, missing, g_heldStreak, (missing > g_repeatMaxMs) ? 1 : 0, filled);
        g_plc.fetch_add(1);
        g_winPlc.fetch_add(1);
        MarkStress();
        BufSample();
        if (NowMs() - pushT0 > g_winPushDurMax.load()) g_winPushDurMax.store(NowMs() - pushT0);
        return;
    }

    g_bytes.fetch_add(len);
    g_winBytes.fetch_add(len);

    // V2 故障注入：只在环境变量打开时生效，用于验证 stall 自恢复。
    const long long sinceStart = now - g_audioStartMs;
    const bool injected = g_stallTest && sinceStart >= kStallTestStartMs &&
                          sinceStart < kStallTestStartMs + kStallTestDurMs;

    int frames = 0;
    int sendRet = 0, recvRet = 0;
    // 0.3-06u：calledDecode 必须实打 —— 注入包里我们确实"没去解"，这个 0 也要记，
    // 才能把"没解"与"解不出"分开；判读时按 pktlen/since_fail 把注入窗排除在外。
    const bool calledDecode = !injected;
    bool ok = false;
    if (calledDecode) {
        ok = DecodePacket(data, len, &frames, kWTagDecoded, &sendRet, &recvRet) && frames > 0;
    }
    if (!ok) {
        // 解不出来先占住时间轴，但兜底有硬上限（E2：≤6 次重复，之后淡出到静音）。
        PushFallback();
        g_failStreak++;
        if (g_failStartMs == 0) g_failStartMs = now;
        if (g_epFirstFail == 0) g_epFirstFail = now;   // 06uD8：恢复延迟四段的 a 起点
        const long long since = now - g_failStartMs;
        // 0.3-06u 打点：一行一包；第 7 次及以后（已转写静音）同样要打
        g_decFailSeq++;
        const int calledNow = calledDecode ? 1 : 0;
        AEvPost(kEvDecFail, since, calledNow, sendRet, recvRet, frames, len,
                (double)g_heldStreak);
        // 1→0 翻转：记录"首个放弃序号"，序号 = 本轮第几个失败事件
        if (g_prevCalledDecode == 1 && calledNow == 0) {
            AEvPost(kEvDecGiveUp, g_decFailSeq, g_heldStreak, since, g_pktSeq);
        }
        g_prevCalledDecode = calledNow;
        MarkStress();
        // 停摆判定改成纯时间口径（≥2 s）：兜底现在 6 帧就转静音，不再靠「重复了多少帧」触发。
        if (since >= kStallWindowMs) {
            HandleStall(injected ? "injected fault (SML_AUDIO_STALL_TEST)" : "decode failing",
                        g_failStreak, since);
        }
        BufSample();
        if (NowMs() - pushT0 > g_winPushDurMax.load()) g_winPushDurMax.store(NowMs() - pushT0);
        return;
    }

    // 真解出帧了：这才是 dec。重复帧永远不计入 dec（A5 口径）。
    g_decFrames.fetch_add(1);
    g_winDec.fetch_add(1);
    // 0.3-06u 打点：失败串刚恢复，先记"首失败→首成功经过的包数"（喂阈值推导）
    if (g_failStreak > 0) {
        AEvPost(kEvDecRecover, g_failStreak, now - g_failStartMs);
    }
    g_failStreak = 0;
    g_failStartMs = 0;
    g_heldStreak = 0;
    g_repeatFrames = 0;   // 06uD9：真声回来了，复制预算重置
    CloseRepeatEpisode();  // 06uD10：这一串复制到此结束，结算一次长度（记账）
    g_decFailSeq = 0;
    g_prevCalledDecode = -1;
    g_flushed = false;
    // E2：断音期间淡出过，真包回来用 25 ms 淡入，避免硬切。
    if (g_fadeActive) {
        g_fadeActive = false;
        StartGainRamp(1.0);
    }
    if (g_reopenPending) {
        g_reopenPending = false;
        AEvPost(kEvReopenOk);
    }
    BufSample();
    if (NowMs() - pushT0 > g_winPushDurMax.load()) g_winPushDurMax.store(NowMs() - pushT0);
}

bool AudioActive() { return g_active.load(); }

// 0.3-06l L1：会话断线判定要看「音频还在不在走」。返回最近一次入环的时刻（毫秒，0=还没有包）。
long long AudioLastPacketMs() { return g_lastPktMsEver.load(); }

// 0.3-06l V6b V2：首包 / 首声两个时刻，只给取证用。-1 = 本次会话还没有。
long long AudioFirstPacketMs() { return g_firstPktMs.load(); }
long long AudioFirstPlayMs() { return g_firstOutMs.load(); }

void AudioPrintStatsIfDue() {
    if (!g_active.load()) return;
    const long long now = NowMs();
    long long elapsed = 0;
    long long bytes = 0, plc = 0, dec = 0, drops = 0, realigns = 0;
    long long stall = 0, reopen = 0, trim = 0, fade = 0;
    long long trimMsWin = 0, rimaxMs = 0;
    long long pjWin = 0, pjMaxWin = 0, insWin = 0;
    long long trim5s = 0, undPgap = 0, undTrim = 0;
    int ringBeforeTrim = -1;
    long long winIn = 0, winOut = 0, winTrimFrames = 0;
    int bufMin = -1, bufMax = -1, bufAvg = -1;
    int ringMax = -1;
    long long pkGapMax = 0;
    long long gapMax = 0, gapP95 = 0, gapN100 = 0;
    long long gapMed = 0, gapN50 = 0;
    long long rgapMax = 0, rgapN100 = 0, pushDurMax = 0;
    int resampPpm = 0;
    {
        std::lock_guard<std::mutex> lk(g_winMtx);
        elapsed = now - g_winStartMs;
        if (elapsed < 10000) return;
        bytes = g_winBytes.exchange(0);
        plc = g_winPlc.exchange(0);
        dec = g_winDec.exchange(0);
        drops = g_winDrops.exchange(0);
        realigns = g_winRealigns.exchange(0);
        stall = g_winStall.exchange(0);
        reopen = g_winReopen.exchange(0);
        trim = g_winTrim.exchange(0);
        trimMsWin = g_winTrimMs.exchange(0);
        rimaxMs = g_winRimaxMs.exchange(0);
        pjWin = g_winPhaseJumps.exchange(0);
        pjMaxWin = g_winPjMax.exchange(0);
        insWin = g_winInserts.exchange(0);
        ringBeforeTrim = g_winRingBeforeMax.exchange(-1);
        fade = g_winFade.exchange(0);
        winIn = g_winInFrames.exchange(0);
        winOut = g_winOutFrames.exchange(0);
        winTrimFrames = g_winTrimFrames.exchange(0);
        resampPpm = (int)lrint(g_resampPpm);
        pkGapMax = g_winPktGapMax.exchange(0);
        // H2：本窗间隙分布。p95 用 nth_element 取，不做全排序（窗口里 ~2000 个样本）。
        gapN100 = g_gapN100.exchange(0);
        gapN50 = g_gapN50.exchange(0);
        gapMax = g_gapMax.exchange(0);
        {
            const int gn = g_gapHistN.exchange(0);
            const int usable = gn < kGapHistMax ? gn : kGapHistMax;
            if (usable > 0) {
                std::vector<int> tmp(g_gapHist, g_gapHist + usable);
                const size_t kth = (size_t)((usable - 1) * 0.95);
                std::nth_element(tmp.begin(), tmp.begin() + kth, tmp.end());
                gapP95 = tmp[kth];
                // 0.3-06o：本窗 pgap 中位数。以前只有 max/p95，中位数靠人眼估，
                // 这也是 (a) 判据「回落到 ≈20 ms 量级」的直接量。
                std::vector<int> tmp2(g_gapHist, g_gapHist + usable);
                const size_t km = (size_t)((usable - 1) * 0.5);
                std::nth_element(tmp2.begin(), tmp2.begin() + km, tmp2.end());
                gapMed = tmp2[km];
            }
        }
        bufMin = g_winBufMin;
        bufMax = g_winBufMax;
        bufAvg = g_winBufN > 0 ? (int)(g_winBufSum / g_winBufN) : -1;
        ringMax = g_winRingMax;
        rgapMax = g_winRenderGapMax.exchange(0);
        rgapN100 = g_winRenderGapN100.exchange(0);
        pushDurMax = g_winPushDurMax.exchange(0);
        // 0.3-06o：trim 5 s 桶与 und 分因在窗口结束时取走并清零
        {
            std::lock_guard<std::mutex> lk5(g_trim5sMtx);
            trim5s = g_trim5sPeak;
            g_trim5sPeak = 0;
            g_trim5sCur = 0;
            g_trim5sStartMs = 0;
        }
        undPgap = g_winUndPgap.exchange(0);
        undTrim = g_winUndTrim.exchange(0);
        g_winBufMin = g_winBufMax = -1;
        g_winRingMax = -1;
        g_winBufSum = g_winBufN = 0;
        g_winStartMs = now;
    }
    RTP_AUDIO_STATS st;
    std::memset(&st, 0, sizeof(st));
    LiGetRTPAudioStats(&st);
    const long long pkt = (long long)st.packetCountAudio - g_winPktLast;
    // 0.3-06r：lost 换成包级口径（FEC 补回 = 真丢的包），老 FEC-failed 块数改叫 lostblk 保留
    const long long lost = (long long)st.packetCountFecRecovered - g_winLostLast;
    const long long lostblk = (long long)st.packetCountFecFailed - g_winLostBlkLast;
    const long long rcv = g_winRcv.exchange(0);
    const long long injWin = g_winInjDrops.exchange(0);
    g_winPktLast = (long long)st.packetCountAudio;
    g_winLostLast = (long long)st.packetCountFecRecovered;
    g_winLostBlkLast = (long long)st.packetCountFecFailed;
    // 0.3-06r 一致性断言（每窗输出前）：推进解码器的包数应 = 收到的包 + FEC 补回的包。
    // 偏差 >1（窗口边界舍入）就打一行 AUDIT，不静默。
    long long auditWin = 0;
    {
        const long long expectRcv = pkt + (lost > 0 ? lost : 0);
        const long long deltaRcv = rcv - expectRcv;
        if (deltaRcv > 1 || deltaRcv < -1) {
            auditWin = 1;
            g_auditsTotal.fetch_add(1);
            std::printf("AUDIT win pkt=%lld lost=%lld lostblk=%lld rcv=%lld expect_rcv=%lld delta=%lld inj=%lld\n",
                        pkt, lost, lostblk, rcv, expectRcv, deltaRcv, injWin);
            std::fflush(stdout);
        }
    }
    // 0.3-06u 硬验收②：AVERROR_EOF 计数必须为 0。每窗都打一行（0 也要有据可查），
    // 因为修法①生效后这个数恒为 0，不能靠"日志里没有 DECFAIL"来反推。
    std::printf("AEOF win eof=%lld flush_retry=%lld\n", g_eofCount.load(), g_eofFlush.load());
    // 0.3-06u 口径裁定：T_repeat 分档只看"实测真音频空档"，不看注入参数。
    // gap_real_max = 本窗最长空档（距上一帧真实音频），gap_real_all = 全程最长。
    {
        const long long gapWin = g_winGapRealMax;
        g_winGapRealMax = 0;
        std::printf("AGAP win gap_real_max=%lld gap_real_all=%lld\n", gapWin, g_gapRealMaxAll);
    }
    // 0.3-06u 06uD8（只量不改）：缺口长度直方图 + 恢复延迟四段分解。
    //   直方图 10 ms 一桶，用于回答"单次缺失 ≤50 ms 的占比能不能到 95%"——先有基线再谈可达。
    //   四段：a=末个真帧→首个失败包（FEC/重排等待）；b=首个失败→PLC 启动；
    //         c=PLC 启动→首个成功解码帧；flush 重试次数（正常应恒为 0，非 0 才另议）。
    {
        std::lock_guard<std::mutex> lk(g_epMtx);
        long long tot = 0, le50 = g_winRgapLe50;
        char bins[640];
        int off = 0;
        bins[0] = '\0';
        for (int i = 0; i < kRgapBins; ++i) {
            const long long c = g_winRgapHist[i];
            g_winRgapHist[i] = 0;
            tot += c;
            if (c > 0 && off < 560) {
                if (i == kRgapBins - 1) {
                    off += std::snprintf(bins + off, sizeof(bins) - (size_t)off, " ge400:%lld", c);
                } else {
                    off += std::snprintf(bins + off, sizeof(bins) - (size_t)off, " %d:%lld", i * 10, c);
                }
            }
        }
        g_winRgapLe50 = 0;
        auto stat = [](std::vector<long long>& v, long long* med, long long* p95, long long* mx) {
            *med = *p95 = *mx = 0;
            if (v.empty()) return;
            std::sort(v.begin(), v.end());
            *med = v[(v.size() - 1) / 2];
            *p95 = v[(size_t)((double)(v.size() - 1) * 0.95)];
            *mx = v.back();
        };
        long long aM, aP, aX, bM, bP, bX, cM, cP, cX;
        stat(g_winEpA, &aM, &aP, &aX);
        stat(g_winEpB, &bM, &bP, &bX);
        stat(g_winEpC, &cM, &cP, &cX);
        const size_t epN = g_winEpA.size();
        g_winEpA.clear(); g_winEpB.clear(); g_winEpC.clear();
        std::printf("AGHIST win n=%lld le50=%lld pct=%.1f bins=%s\n",
                    tot, le50, tot > 0 ? 100.0 * (double)le50 / (double)tot : 0.0,
                    bins[0] ? bins : " none");
        std::printf("AREC win n=%zu a_med=%lld a_p95=%lld a_max=%lld b_med=%lld b_p95=%lld b_max=%lld "
                    "c_med=%lld c_p95=%lld c_max=%lld flush=%lld\n",
                    epN, aM, aP, aX, bM, bP, bX, cM, cP, cX, g_eofFlush.load());
    }
    // 0.3-06u 06uD10（只记账，不改行为）：复制 episode 的"次数 + 单次长度分布"。
    //   为什么单独打一行：heldf 是窗口累计样本数，降一半既可能是次数减半，也可能是每次变短；
    //   而"单次残留 ≤20 ms"只能按单次判。单位一律毫秒，不写"帧"。
    //   maxall 是全程单次最长，跨窗保留（判据看这个，不看窗口累计）。
    {
        CloseRepeatEpisode();   // 跨窗还没结算的那一次也记上（会在本窗算一次、下窗重新开始）
        std::lock_guard<std::mutex> lk(g_repMtx);
        const size_t n = g_winRepMs.size();
        long long med = 0, p95 = 0, mx = 0, sum = 0;
        if (n > 0) {
            std::sort(g_winRepMs.begin(), g_winRepMs.end());
            med = g_winRepMs[(n - 1) / 2];
            p95 = g_winRepMs[(size_t)((double)(n - 1) * 0.95)];
            mx = g_winRepMs.back();
            for (long long v : g_winRepMs) sum += v;
        }
        g_winRepMs.clear();
        std::printf("ARPT win n=%zu med_ms=%lld p95_ms=%lld max_ms=%lld sum_ms=%lld maxall_ms=%lld cap_ms=%lld\n",
                    n, med, p95, mx, sum, g_repMaxMsAll.load(), kRepeatHardMs);
    }
    // 0.3-06u 硬验收③：时间轴守恒。len<=0 直接返回后，推进时间轴的责任转移到调用方，
    // 必须证明"每个包（真包 + 缺包）都换回一份 5 ms 的时间轴"，账没漏。
    //   delta = (真包数 + 缺包数) − (解码帧 + 重复帧 + 静音帧)
    // hole>0 的窗口不判定（洞块暂存/缝合会暂时吃掉帧，属既有机制）。
    {
        // 单位统一成「样本」再比：dec 是解码帧数（每帧 g_frameSamples 个样本），
        // held/silent 两个计数器本来就是样本数。06uD5 实测：混单位会算出 delta=-1912，
        // 而实际时间轴一帧不差（1992×240 + 1920 == (1992+8)×240），是个假 LEAK。
        const long long heldF = g_winFillHeld.exchange(0);
        const long long silentF = g_winFillSilent.exchange(0);
        const long long fs = (g_frameSamples > 0) ? g_frameSamples : 240;
        const long long delta = (rcv + plc) * fs - (dec * fs + heldF + silentF);
        const long long holeTotal = g_winWtag[kWTagHole].load();
        const long long holeW = holeTotal - g_atimeHoleSeen;   // 本窗新增，不是累计
        g_atimeHoleSeen = holeTotal;
        const char* verdict =
            (holeW > 0) ? "hold" : ((delta >= -fs && delta <= fs) ? "ok" : "LEAK");
        std::printf("ATIME win pkt=%lld plc=%lld dec=%lld heldf=%lld silentf=%lld delta=%lld hole=%lld verdict=%s\n",
                    rcv, plc, dec, heldF, silentF, delta, holeW, verdict);
    }
    std::fflush(stdout);
    // E3：本窗有丢包也当抖动处理（PLC 计数之外的口径，两者都算）。
    if (lost > 0) MarkStress();
    // recv 口径与 VSTAT 一致：窗口内字节 × 8 / 窗口毫秒数 = kbps。
    const long long recvKbps = elapsed > 0 ? bytes * 8 / elapsed : 0;
    // G1/G4：本窗实测漂移。正数=入比出快（环在涨），负数=出比入快（环在干）。
    // 被削掉/被丢掉的帧不算「放出去了」，所以要从入里扣掉，否则 ppm 会变成「削了多少」。
    // 0.3-06k K1：这个字段 06g 起叫 ppm，但它是「实测漂移」不是「调节量」，两回事，
    // 容易和 resamp= 混淆（resamp 是限幅后的调节命令，恒在 ±10000 内）。改名 ppm_raw。
    // 语义：本 10 s 窗口内 (净入帧 - 播出帧) / 播出帧 × 1e6，含环缓冲排空/填充，无量程限制；
    // 起播那窗恒为大负数（预缓冲 60 ms 被一次性放空），不代表任何缺陷。
    const long long netIn = winIn - winTrimFrames - drops;
    const long long ppm = winOut > 0 ? (netIn - winOut) * 1000000LL / winOut : 0;
    // D1（0.3-06d）：realigns 必须有出口。原来只在 drops>0 时打第二行，没丢帧但发生过
    // 重新预缓冲就完全看不见，"不丢点"无法被证明。这里并进主行，写成「本窗 / 累计」：
    // 斜杠前是这一窗（10 s）内新增的次数，斜杠后是本次 AudioInit 以来的总数。
    // 0.3-06e：再加 fade=（本窗淡出次数，E2）与 jbuf=<当前目标>/<峰值>（E3）。
    // 0.3-06h H2：pgap 改成 max / p95 / n>100ms。最大值单看分不清「一次长空档」和
    // 「一堆 100–200 ms 的小空档」，p95 和计数才看得出是成簇还是偶发。
    std::printf("ASTAT recv=%lld pkt=%lld lost=%lld lostblk=%lld audit=%lld inj=%lld plc=%lld dec=%lld stall=%lld reopen=%lld trim=%lld trim_ms=%lld/%lld rimax=%lld rpre=%d phasejump=%lld/%lld pjmax=%lld insert=%lld/%lld insblk=%lld wtag=%lld/%lld/%lld/%lld/%lld/%lld hole=%lld realigns=%lld/%lld fade=%lld jbuf=%d/%d ring=%d ppm_raw=%lld resamp=%d pgap max=%lld p95=%lld n>100ms=%lld buf=%d/%d/%d ms in=%lld out=%lld devready=%lld firstpkt=%lld firstout=%lld firstwall=%lld rgap=%lld/%lld pdup=%lld dev=%s und=%lld lkah=%lld pgap_med=%lld n>50ms=%lld trimmax_single=%lld trim_win=%lld trim_5s=%lld und_pgap=%lld und_trim=%lld awrite=%s evdrop=%lld\n",
                recvKbps, pkt > 0 ? pkt : 0, lost > 0 ? lost : 0, lostblk > 0 ? lostblk : 0,
                auditWin, injWin, plc, dec, stall, reopen, trim,
                trimMsWin, g_trimMs.load(), rimaxMs, ringBeforeTrim, pjWin, g_phaseJumps.load(),
                pjMaxWin, insWin, g_inserts.load(), g_insertBlocked.load(),
                g_winWtag[kWTagDecoded].exchange(0), g_winWtag[kWTagPlc].exchange(0),
                g_winWtag[kWTagHeld].exchange(0), g_winWtag[kWTagFallback].exchange(0),
                g_winWtag[kWTagPad].exchange(0), g_winWtag[kWTagHole].exchange(0),
                g_holeEvents.load(),
                realigns, g_realigns.load(), fade, g_jbufTargetMs, g_jbufPeakMs, ringMax, ppm,
                resampPpm, gapMax, gapP95, gapN100, bufMin, bufAvg, bufMax, winIn, winOut,
                g_devReadyMs.load(), g_firstPktMs.load(), g_firstOutMs.load(),
                g_firstPktWall.load(),
                rgapMax, rgapN100, pushDurMax,
                Narrow(g_devName).c_str(), g_underruns.load(), g_lookaheadEvents.load(),
                gapMed, gapN50, rimaxMs, trimMsWin, trim5s, undPgap, undTrim,
                AEvModeName(), g_evDropped);
    if (drops > 0) {
        std::printf("        audio drops=%lld realigns=%lld（缓冲满丢帧/重新预缓冲，本卡口径该为 0）\n",
                    drops, realigns);
    }
    std::fflush(stdout);
}

// 0.4-B：供分发层/私有诊断取证使用的轻量出口。
void DiagHooksInit() { LossInjectInitOnce(); }
long long DiagInjectedTotal() { return g_injDrops.load(); }
const char* DiagBuildTag() { return kAEvBuild; }
bool DiagIsPrivate() { return kPrivateDiag; }

}  // namespace legacy

}  // namespace sml






