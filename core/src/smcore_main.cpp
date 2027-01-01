// T05-B: real handshake against Sunshine — HTTP(S) API + NVIDIA PIN pairing, then
// LiStartConnection. No video decoding yet: frames are counted and dropped, so this stage
// proves "negotiated + connected + stable", nothing more.
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <iphlpapi.h>
#include <icmpapi.h>
#pragma comment(lib, "iphlpapi.lib")
#pragma comment(lib, "ws2_32.lib")

#include "Limelight.h"
#include "smcore_crypto.h"
#include "smcore_http.h"

// Phase C: real decode + present, reusing the T04 modules (Gpu/Renderer/Decoder) and the
// shared mount glue (sml::EmbedHost) that pins the picture onto the host window's slot.
// 0.3-06：音频渲染器（WASAPI 共享模式 + FFmpeg Opus 解码）。视频路径不受影响。
#include "sml_audio.h"
#include "sml_decoder.h"
#include "sml_embed.h"
#include "sml_gpu.h"
#include "sml_input.h"
#include "sml_gamepad.h"
#include "sml_renderer.h"

// Declared by hand instead of including sml_log.h: that header brings sml::NowMs(), which is
// ambiguous against this file's own NowMs() under `using namespace sml`.
namespace sml {
bool LogOpenConsole();
}

#include <tlhelp32.h>

#include <algorithm>
#include <cctype>
#include <atomic>
#include <chrono>
#include <cmath>   // 0.3-16：p95 取整用 ceil
#include <ctime>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <io.h> // _isatty/_fileno：判断 stdin 是不是控制台（0.2-04 非交互模式）
#include <cstring>
#include <deque>
#include <filesystem>
#include <iostream>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

using namespace sml;

static const auto g_t0 = std::chrono::steady_clock::now();
static long long NowMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now() - g_t0).count();
}
// 0.3-16：queue/decode 都在毫秒以下，毫秒粒度会把 1.2 ms 记成 1 或 2，统一用微秒取差值。
static long long NowUs() {
    return std::chrono::duration_cast<std::chrono::microseconds>(
               std::chrono::steady_clock::now() - g_t0).count();
}
static std::atomic<bool> g_quit{false};
/* 0.11-F 卡7：--no-cancel-on-exit。主机 /cancel 是「整机取消应用」（不认 uniqueid，会把该主机上
   所有串流会话一起停掉）。Electron 主进程拉起本进程时总是带上它：本会话收尾只做自己的 teardown
   （LiStopConnection），不发 /cancel；由主进程按「同主机活动会话计数」决定——计数归零时主进程单独
   跑 `smcore --release` 发一次 /cancel。不带这个参数（手工/脚本直跑）保持老行为，收尾自己发 /cancel。 */
static bool g_noCancelOnExit = false;
/* 0.10 卡9：前台窗口 HWND 变化上报线程。主进程据此判断「当前前台是不是本进程的 Electron 窗口」，
   不再把 BrowserWindow.getFocusedWindow() 返回 null 当成「切到别人家了」（全屏串流中 null 是常态）。
   只在 HWND 变化时打一行 `FG hwnd=0x........`，不刷屏；查询节拍 10ms（要求 ≤200ms）。 */
static std::atomic<bool> g_fgWatchStarted{false};
static void ForegroundWatchLoop() {
    HWND last = (HWND)(uintptr_t)1;  // 哨兵：保证首拍必打一行当前前台 HWND
    while (!g_quit.load()) {
        HWND fg = GetForegroundWindow();
        if (fg != last) {
            last = fg;
            std::printf("FG hwnd=0x%08llX\n", (unsigned long long)(uintptr_t)fg);
            std::fflush(stdout);
        }
        Sleep(10);
    }
}
static std::atomic<long long> g_videoFrames{0};
static std::atomic<long long> g_videoBytes{0};
static std::atomic<bool> g_connected{false};
// 收帧心跳（-1 = 还没收到过帧）。主机即使桌面完全静止，也会按目标帧率补重复帧，所以
// "连续一段时间没有新解码单元"就是链路死了，不用等 TCP 超时（那个要十几秒到几十秒，
// 用户看到的是画面定格却什么都点不动）。只看收帧，不看发送失败——发送失败发现得太晚。
static std::atomic<long long> g_lastFrameMs{-1};
static const long long kStallMs = 2000;       // 暂停：停发输入，但不补松
static const long long kTerminateMs = 15000;  // 终止：补松 + 提示重连
// 0.3-06l L1：会话断开判据。音频无包 且 视频无帧同时超过 3 秒才算，只坏一样不判。
// 3 秒是用户可感知的硬边界：再短会把"主机桌面静止 + 音频短抖动"误判成断线。
static const long long kSessLostMs = 2800;   // 判"连续约 3 秒音视频双停"；配合 200ms 轮询保证检出 <=3s
static std::atomic<bool> g_sessLost{false};   // 已判会话断开（主循环退出后以退出码 23 交给上层重连）
// 0.2-19 步骤1 判别实验：逐帧到达间隙。心跳只报 >=2000ms，500ms~2s 的卡顿粒度不够，
// 这里在收帧入口逐帧算 gap，>=500ms 即记一次，用于区分编解码侧/链路侧。
static std::atomic<long long> g_prevFrameMs{-1};
static std::atomic<long long> g_gap500Count{0};
static std::atomic<long long> g_gapMaxMs{0};
// 0.2-19 §2 recv 埋点 + §3.3 IDR 重试：主循环 tick 驱动，不新增 OS 定时器/周期线程。
static std::atomic<long long> g_lastIdrMs{-1};    // 最近一次收到 IDR/关键帧的时刻（DrSubmit）
static std::atomic<long long> g_idrRetrySent{0}; // 本会话累计发出的 IDR 重试次数
static std::atomic<long long> g_idrRetryOk{0};   // 重试后收到新 IDR 的 episode 数
// 画面暂停期间输入泵不发任何包，也不补松：抖 3 秒就把用户按着的 W 松掉，人物停下比画面
// 卡一下更糟。实测主机对 3/5/8/10/20/40 秒的中断都能自己接回来，所以 15 秒终止足够宽。
static std::atomic<bool> g_paused{false};
// 任务 B 悬停接管：网页层判断光标在不在画面矩形里（CSS 值它自己比，坐标不给我们），
// 只把布尔值经 IPC 递过来；位置依旧由 C++ 用 GetCursorPos 取物理像素。
static std::atomic<bool> g_hover{false};
// 0.3-07 屏幕模式：0=窗口 1=无边框全屏 2=实际大小（1:1）。独占（SetFullscreenState）已整体删除。
// 只控制呈现形态：解码器、解码队列、会话与码率一概不动，切换时连 ANNOUNCE 都不重发。
static std::atomic<int> g_dispWant{0};
// Repeat-frame accounting. When the capture source has nothing new, Sunshine re-sends the previous
// encoded packet verbatim (only the timestamp moves), so consecutive units are byte-identical.
// Requesting a frame rate above the source refresh rate therefore yields a duplicate ratio near
// 50% (one real + one copy) — that is the only trustworthy way to tell a real 120 from 60 padded
// with repeats; the fps counter alone cannot distinguish them.
static std::atomic<long long> g_pairTotal{0};
static std::atomic<long long> g_pairSameSize{0};
static std::atomic<long long> g_pairSameBytes{0};
// Decoded-picture identity (SML_HASH_FRAMES=1). Stronger than the packet-level test above: a host
// repeating a frame may re-encode it (bytes differ, pixels identical), so only the pixels settle it.
static bool g_hashFrames = false;
static std::atomic<long long> g_picPairs{0};
static std::atomic<long long> g_picRepeats{0};
static int g_bitrate = 0;        // 用户要的码率（原样，用于显示）
static int g_videoCapKbps = 0;   // 按 Sunshine 的记账规则算出来的主机侧视频上限

// 0.3-02b T01：接收侧视频到达滑窗统计。只打印 VSTAT，不参与任何决策、不改 cfg.bitrate。
// recv=解码前 AU 字节/窗口秒数*8/1000（不含 FEC 冗余与音频）；req 取 g_videoCapKbps（视频口径）。
static std::atomic<long long> g_sessionSeq{0};
// 0.3-16：三段耗时的滑窗，口径见 docs/0.3-16-统计插桩口径.md。只采样、只聚合，不参与任何决策。
// 样本上限 4096：240 fps 跑满 10 s 也只有 2400 个，够算 p95；超出的样本直接丢，不再进窗口。
struct LatWindow {
    static constexpr size_t kCap = 4096;
    double samples[kCap] = {};
    double sumMs = 0.0;
    double maxMs = 0.0;
    size_t n = 0;
};
struct VstatWindow {
    std::mutex mtx;
    long long startMs = 0;
    long long lastAuMs = 0;
    long long bytes = 0;
    long long maxGapMs = 0;
    LatWindow host;   // 主机侧处理（采集就绪 -> 可发出）
    LatWindow dec;    // 客户端一次解码调用（送入 -> 出帧）
    LatWindow queue;  // 客户端队列等待（收到 AU -> 送进解码器）
    // 0.3-17：AU / 帧 / 合并 / 真缺帧。口径见 docs/0.3-17-帧合并与真缺帧.md。
    long long au = 0;           // 本窗口收到的、带画面数据的 AU 数
    long long mg = 0;           // 其中「一个 AU 装了 >1 个画面」的 AU 数（按 AU 计一次）
    long long picsParsed = 0;   // 成功数出画面个数的 AU 数；为 0 时 mg/mx 输出 -1（没样本）
    // 0.3-15：本窗口「数出来的画面总数」= Σ(每个 AU 的画面数)。mx = picsSum - picsParsed
    // 就是合并多出来的帧数（口径见 docs/0.3-15-超发提示与受损率.md）。
    long long picsSum = 0;
    long long lost = 0;         // 本窗口按帧序号断档判出的真缺帧数
    long long lastFrameNo = -1; // 上一个 AU 的帧序号（跨窗口连续；新会话才清 -1）
    long long frBase = -1;      // 窗口起点的解码出帧计数（fr = 现计数 - 它；-1=窗口还没开）
};
static VstatWindow g_vstat;

// 0.10 卡3：1 秒粒度界面统计窗口。独立结构体、独立互斥锁、独立计时与清零，与上面的 10 秒窗口
// g_vstat 互不引用、互不清零；只打印独立一行 VSTAT1（行首标记与 VSTAT 严格分开），只给界面状态栏
// 帧率用，不进自动码率/历史记录/诊断。dec 与 10 秒行的 fr 同源（都是 g_framesDecoded 的窗口增量）。
// 帧率口径：dec 是该窗口内解码出的帧数，窗口 1000ms，所以帧率 = dec / 1.0；静止桌面偏低属正常。
struct Vstat1Window {
    std::mutex mtx;
    long long startMs = 0;
    long long lost = 0;         // 本窗口按帧序号断档判出的真缺帧数
    long long mg = 0;           // 本窗口「一个 AU 装了 >1 个画面」的 AU 数（按 AU 计一次）
    long long picsParsed = 0;   // 成功数出画面个数的 AU 数；为 0 时 mg/mx 输出 -1（没样本）
    long long picsSum = 0;      // 本窗口 Σ(每个 AU 的画面数)；mx = picsSum - picsParsed
    long long lastFrameNo = -1; // 上一个 AU 的帧序号（跨 1 秒窗口连续；新会话才清 -1）
    long long frBase = -1;      // 窗口起点的 g_framesDecoded 计数（dec = 现计数 - 它；-1=窗口还没开）
};
static Vstat1Window g_vstat1;

// 负值 / 离谱值（> 65.5 s）不采：宁可这窗口输出 -1，也不让一个坏样本把 p95 带偏。
static void LatAdd(LatWindow& w, double ms) {
    if (!(ms >= 0.0) || ms > 65535.0) return;
    if (w.n >= LatWindow::kCap) return;
    w.samples[w.n++] = ms;
    w.sumMs += ms;
    if (ms > w.maxMs) w.maxMs = ms;
}
static void VstatAddQueue(double ms) {
    std::lock_guard<std::mutex> lk(g_vstat.mtx);
    LatAdd(g_vstat.queue, ms);
}
static void VstatAddDec(double ms) {
    std::lock_guard<std::mutex> lk(g_vstat.mtx);
    LatAdd(g_vstat.dec, ms);
}
// avg/p95/max 三个数，单位 ms，一位小数；没采到样输出 -1（不能输出 0）。
static void LatTriple(const LatWindow& w, char* out, size_t outLen) {
    if (w.n == 0) {
        std::snprintf(out, outLen, "-1");
        return;
    }
    double avg = w.sumMs / (double)w.n;
    std::vector<double> sorted(w.samples, w.samples + w.n);  // 每 10 s 才排一次，4096 个以内
    std::sort(sorted.begin(), sorted.end());
    const size_t p95 = (size_t)(std::ceil((double)sorted.size() * 0.95)) - 1u;
    std::snprintf(out, outLen, "%.1f/%.1f/%.1f", avg, sorted[p95], w.maxMs);
}
static void LatReset(LatWindow& w) {
    w.sumMs = 0.0;
    w.maxMs = 0.0;
    w.n = 0;
}
static void ResetVstatWindow() {
    std::lock_guard<std::mutex> lk(g_vstat.mtx);
    g_vstat.startMs = 0;
    g_vstat.lastAuMs = 0;
    g_vstat.bytes = 0;
    g_vstat.maxGapMs = 0;
    LatReset(g_vstat.host);
    LatReset(g_vstat.dec);
    LatReset(g_vstat.queue);
    g_vstat.au = 0;
    g_vstat.mg = 0;
    g_vstat.picsParsed = 0;
    g_vstat.picsSum = 0;
    g_vstat.lost = 0;
    g_vstat.lastFrameNo = -1;  // 新会话：序号重新从 1 开始，别拿上一场的尾号来比
    g_vstat.frBase = -1;       // 由窗口里第一个 AU 现取（解码计数在下面才声明）
}
// 0.10 卡3：只清新会话的 1 秒窗口，不复用、不触碰上面的 10 秒窗口状态。
static void ResetVstat1Window() {
    std::lock_guard<std::mutex> lk(g_vstat1.mtx);
    g_vstat1.startMs = 0;
    g_vstat1.lost = 0;
    g_vstat1.mg = 0;
    g_vstat1.picsParsed = 0;
    g_vstat1.picsSum = 0;
    g_vstat1.lastFrameNo = -1;
    g_vstat1.frBase = -1;
}

// ---- phase C: video out (decode + native window) ----
struct VideoUnit {
    std::vector<unsigned char> data;  // one Annex-B access unit (SPS/PPS/IDR/slice)
    bool key = false;                 // IDR
    bool paramsChanged = false;       // SPS/PPS differ from the last ones we decoded
    double enqUs = 0.0;               // 0.3-16：入队时刻（微秒），用于算 queue 等待
};
static std::mutex g_vmu;
static std::deque<VideoUnit> g_vq;
static const int kMaxQueuedUnits = 24;  // absorbs the burst that lands while the window opens
static std::atomic<bool> g_videoOut{false};
static std::atomic<long long> g_framesDecoded{0};
static std::atomic<long long> g_framesPresented{0};   // 真显示到屏幕上（Present 返回 S_OK）
// 显示相关的观测计数（0.3-24：可见性只作观测，不参与成功判据）
static std::atomic<long long> g_framesOccluded{0};    // Present 返回 DXGI_STATUS_OCCLUDED：被遮挡，流照跑
static std::atomic<long long> g_framesNotShown{0};    // 窗口最小化 / 客户区为 0：跳过显示，解码照跑
static std::atomic<int> g_visible{1};                 // 画面当前是否可见：1=可见 0=最小化/不可见
static std::atomic<long long> g_unitsDropped{0};
static std::atomic<long long> g_paramsRebuilds{0};
static std::atomic<long long> g_decodeErrs{0};
static std::atomic<int> g_qDepth{0};   // current queue depth, published by DrSubmit
static std::atomic<int> g_qPeak{0};    // peak since the last stats line
// 0.3-41 T0：统计行统一成 VSTAT 一版。分辨率/帧率/队列峰值也进 VSTAT，所以这里留住当前帧尺寸。
static std::atomic<int> g_resW{0};
static std::atomic<int> g_resH{0};
static std::atomic<long long> g_spsSeen{0};  // units that carried an SPS NAL (diagnostic)
static bool g_sawIdr = false;  // protected by g_vmu
static std::vector<unsigned char> g_sps, g_pps;
// AV1 走 OBU：没有 NAL SPS/PPS，别用 H.264 的解析器去猜（DrSetup 里按协商结果置位）。
static std::atomic<bool> g_av1Stream{false};
static bool g_paramsPending = false;  // params changed in a unit we could not queue
// 0.3-12：SPS/PPS 字节变了但六项语义没变 -> 只刷新缓存，不重开解码器（可数证据）。
static std::atomic<long long> g_paramsSkipRebuilds{0};
static std::string g_dumpBackDir;     // --dump-back: read back the presented frame every 60 frames
/* 0.3-04 解码器优先级：候选顺序来自 --decoder-priority（app 侧「解码器优先级」列表），
   --decoder-force 只用于「软件解码」这种明确强制；选中的后端记在这里，SPS 变化重开时沿用。 */
static std::string g_decoderPriority = "d3d11va,software";
static std::string g_decoderForce;
/* 0.3-40：--codec-order "av1,hevc,h264"。空 = 没给，沿用 --codec 单值的老路径；
   给了就按顺序挨个看主机 /serverinfo 报的 codecModes，第一个支持的就是本次请求的家族。
   退档一律打 CODEC order 行，不许静默换格式。 */
static std::string g_codecOrder;
/* 0.3-06y：--codec 显式指定了单一家族（不是 auto / 没给）时为 true。
   0.5-B4 口径变更：这种模式下主机没报这个家族时，不再当错误终止，而是按 av1 → hevc → h264
   固定链退一档并提示一次（「请求编码 = 实际编码」那条红线已在 0.5-B4 推翻，见 docs/0.5-B4-evidence/结论.md）。 */
static bool g_codecExplicit = false;
static std::string g_codecName;   // g_codecExplicit 时用户指定的那个家族名（只用于日志/报错）
/* 0.5-B5：主机编码能力缓存。主进程按「主机证书指纹」存一份上次真实读到的 codecModes，
   只有 /serverinfo 里读不到 ServerCodecModeSupport 时才用它兜底（见 FetchServerInfo）。
   0 = 没有缓存。fp / age 只用于日志，不参与任何判断。 */
static int g_codecCapsCache = 0;
static std::string g_codecCapsFp;
static long long g_codecCapsAge = 0;
/* 0.7-C C1：--use-vdd 1 = 走官方 display_device 虚拟屏路径（/launch 追加 useVdd=1，主机侧按会话创建/销毁 ZakoVDD）；
   --display-id <device_id> = 走官方 display_name=<device_id> 指定物理屏。
   跟随被控端的宽高/刷新率已由主进程从 /displays（is_primary=true 屏的 current_mode）解好，按普通 --width/--height/--fps 传入。 */
static int g_useVdd = 0;
static std::string g_displayId;
/* 0.7-D D3 / 0.7-D-R E2：--custom-screen-mode 只接受官方 device_prep_e 整数：
   3 = ensure_only_display（独占两档：物理独占/虚拟独占；主机 nvhttp.cpp:241 customScreenMode →
       parsed_config.cpp:334-354 resolve_device_prep；VDD 目标由 to_vdd_prep 映射 vdd_prep_e::display_off）；
   4 = ensure_secondary（扩展虚拟屏：显式把原物理主屏放第一组、其余物理屏随后、VDD 作副屏；
       VDD 目标由 to_vdd_prep(ensure_secondary) 映射 vdd_prep_e::vdd_as_secondary，
       不再发 0/no_operation 依赖 Windows 记住的旧拓扑）。
   0/默认 = 不发，沿用主机配置；其它值（含 2）退出码 2。绝不发 display_off 字面值。 */
static int g_customScreenMode = 0;
/* 0.11-G：本次 /launch 实际带出的 clientname。主机会话名以它为准（nvhttp.cpp session_client_name），
   主进程的 /bitrate 必须用同一个值，不能再拿设备卡片名去猜。在 main() 参数解析完后赋值。 */
static std::string g_launchClientName;
/* BuildVideoFormatMask 定义在 StartStream 之后（注释在 T06 那一段），这里先声明，
   让 StartStream 里的顺序选档能复用同一张掩码表，别复制一份。 */
static int BuildVideoFormatMask(const std::string& codec, int colorBits, bool wantHdr);
static std::string g_decoderBackend;  // 本路实际选中（空 = 还没选）
static long long g_probeCount = 0;    // ProbeAuSize calls (SPS/PPS change only), guarded by g_vmu
static double g_probeSumMs = 0.0;     // total ms spent inside ProbeAuSize, guarded by g_vmu
static double g_probeMaxMs = 0.0;     // worst single call, guarded by g_vmu

// ---------------------------------------------------------------- 初始化观测 + 超时
// 这一整段只做观测和超时判定，不参与任何视频链路决策（除了"超时就放弃这次初始化"）。
// 统一口径（别再改，否则日志读不懂）：
//   就绪 = 解码出第 1 帧，即 g_framesDecoded 由 0 变 1。
//          不是"窗口出现"，不是"收到包"，也【不是】"已经显示到屏幕上"。
//          0.3-24 起与可见性解耦：窗口最小化 / occluded 只让 visible=0，
//          解码与统计照跑，就绪照样成立——"看不到"不等于"起不来"。
//          显示与否单独统计（g_framesPresented / g_framesOccluded / g_framesNotShown / g_visible）。
//   卡住 = 从 T2（进 CreateOverlay / D3D 设备创建）起 15 秒仍未解码出帧。
//   T1   = 会话已建立（LiStartConnection 返回 0）。卡在 T1 之前是在等主机
//          （例如"主机上还有应用没结束"），走已有的连接超时，不算初始化超时。
static const long long kInitTimeoutMs = 15000;  // 判定"卡住"
static const long long kInitHardMs = 25000;     // 兜底：主线程彻底不动也不能无限挂着

enum {
    kInitNone = 0,
    kInitOverlay,
    kInitDevice,
    kInitAdapter,
    kInitRenderer,
    kInitDecoder,
    kInitWaitFrame,
    kInitReady
};
static std::atomic<int> g_initStage{kInitNone};
static std::atomic<double> g_t1Ms{-1.0};
static std::atomic<double> g_t2Ms{-1.0};
static std::atomic<double> g_readyMs{-1.0};

/* 0.3-36：会话（RTSP）状态独立成一维。
   以前判据只有 recv（有没有视频包），「会话没建」和「会话建了但没数据」都落进 no_data，
   文案写「网络没到数据」，把人指向网速，实际可能是根本没连上主机。 */
enum {
    kSessNone = 0,
    kSessConnecting,
    kSessEstablished,
    kSessFailed
};
static std::atomic<int> g_session{kSessNone};
static std::atomic<double> g_sessTryMs{-1.0};   // 开始尝试连接的进程内时刻
static std::atomic<double> g_sessOkMs{-1.0};    // 会话建立的进程内时刻（= T1）
static std::atomic<bool> g_replayMode{false};   // --replay：离线回放，本来就不连主机
static std::atomic<bool> g_initTimeout{false};
static std::atomic<long long> g_lastInitMs{-1};
static std::atomic<int> g_lastInitResult{0};  // 0=没测 1=就绪 2=超时 3=挂载/初始化失败
static bool g_stressMode = false;             // --init-stress：慢初始化时自动存现场
// --init-stall <ms>：调试故障注入。T2 看门狗启动后、真正建 overlay/解码器之前拖住主线程，
// 人为稳定触发「15 秒没首帧」超时路径（0.1.3-05 用例 A）。
// 刻意【不】包 #ifndef NDEBUG：Release 安装包也要能在现场复现这条路径，否则发版后无法验证；
// 风险靠「主 --help 不列出、只在 --help-all 标注调试用、正常启动不带该参数」来收敛，而不是编译剔除。
static std::atomic<long long> g_initStallMs{0};
static std::atomic<bool> g_watchStop{true};
static std::thread g_watchThread;
// 已创建 GPU 的身份快照，供看门狗 dump（只在 gpu.Create 成功后写）
static std::mutex g_gpuInfoMu;
static std::string g_gpuName;
static unsigned g_gpuLuidHigh = 0, g_gpuLuidLow = 0, g_gpuVramMb = 0, g_gpuVendor = 0;

static const char* InitStageName(int s) {
    switch (s) {
        case kInitOverlay: return "overlay 创建";
        case kInitDevice: return "D3D11 设备创建";
        case kInitAdapter: return "adapter 选择";
        case kInitRenderer: return "渲染器初始化";
        case kInitDecoder: return "解码器初始化";
        case kInitWaitFrame: return "等待首帧";
        case kInitReady: return "已就绪";
        default: return "未开始";
    }
}

static double InitSinceT2() {
    const double t2 = g_t2Ms.load();
    return t2 < 0 ? 0.0 : (NowMs() - t2);
}

/* 0.3-36：会话状态的人话 + 变更日志。三种变更各打一行，带进程内时刻。 */
static const char* SessionName(int s) {
    switch (s) {
        case kSessConnecting: return "connecting";
        case kSessEstablished: return "established";
        case kSessFailed: return "failed";
        case kSessNone: return "none";
        default: return "?";
    }
}
static void SessionSet(int s, const char* why) {
    const double t = NowMs() / 1000.0;
    if (s == kSessConnecting) {
        g_sessTryMs.store(NowMs());
        g_session.store(s);
        std::printf("[init] 会话状态: connecting（开始尝试连接 RTSP，进程内 %.3fs）\n", t);
    } else if (s == kSessEstablished) {
        const double st = g_sessTryMs.load();
        const double now = (double)NowMs();
        g_sessOkMs.store(now);
        g_session.store(s);
        std::string extra;
        if (st >= 0) extra = "，尝试耗时 " + std::to_string((long long)(now - st)) + " ms";
        std::printf("[init] 会话状态: established（RTSP 会话已建立，进程内 %.3fs%s）\n", t,
                    extra.c_str());
    } else {
        g_session.store(s);
        std::printf("[init] 会话状态: %s（%s，进程内 %.3fs）\n", SessionName(s),
                    (why && *why) ? why : "无附加原因", t);
    }
    std::fflush(stdout);
}

// 每步都打"开始"，配对打"完成 + 耗时"。
static double InitBegin(int stage) {
    g_initStage.store(stage);
    std::printf("[init] +%7.3fs 开始 %s\n", InitSinceT2() / 1000.0, InitStageName(stage));
    std::fflush(stdout);
    return (double)NowMs();
}
static void InitEnd(int stage, double beginMs) {
    const double ms = (double)NowMs() - beginMs;
    std::printf("[init] +%7.3fs 完成 %s，耗时 %.0f ms\n", InitSinceT2() / 1000.0,
                InitStageName(stage), ms);
    std::fflush(stdout);
}

static int CurrentThreadCount() {
    int n = 0;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
    if (snap == INVALID_HANDLE_VALUE) return -1;
    THREADENTRY32 te{};
    te.dwSize = sizeof(te);
    const DWORD me = GetCurrentProcessId();
    if (Thread32First(snap, &te)) {
        do {
            if (te.th32OwnerProcessID == me) ++n;
        } while (Thread32Next(snap, &te));
    }
    CloseHandle(snap);
    return n;
}

/* 0.3-36：T1/T2/T3(就绪)/会话状态四者的自洽检查。
   正常情况下 live 路径必须是 session=established → T1 → T2 → T3 这个次序；
   T2 有值而 T1 没值，说明根本不在 live 路径上（例如 --replay），或者打点被写坏了。 */
static std::string InitConsistency(int sess, double t1, double t2, double rd) {
    if (t2 >= 0 && t1 < 0) {
        return g_replayMode.load() ? "T2 without T1 (replay 路径，本来就不连主机)"
                                   : "T2 without T1";
    }
    if (t1 >= 0 && t2 >= 0 && t2 + 1.0 < t1) return "T2 before T1";
    if (rd >= 0 && t2 < 0) return "T3 without T2";
    if (sess == kSessEstablished && t1 < 0) return "session established without T1";
    if (sess != kSessEstablished && t1 >= 0) return "T1 without established session";
    return "ok";
}

// 现场快照：当前阶段、时间、三个计数器、线程数、adapter、DXGI 输出与当前模式。
// 不碰进程内存，只列状态。
static void DumpInitContext(const char* reason, FILE* out) {
    if (!out) return;
    const double t1 = g_t1Ms.load();
    const double t2 = g_t2Ms.load();
    const double rd = g_readyMs.load();
    std::fprintf(out, "===== smcore init dump =====\n");
    std::fprintf(out, "原因       : %s\n", reason ? reason : "");
    std::fprintf(out, "进程内时刻 : %.3fs\n", NowMs() / 1000.0);
    std::fprintf(out, "路径       : %s\n",
                 g_replayMode.load() ? "replay（离线回放，本来就不连主机）" : "live（连主机）");
    std::fprintf(out, "会话状态   : %s\n", SessionName(g_session.load()));
    std::fprintf(out, "T1 会话建立: %s\n", t1 < 0 ? "(未到)" : std::to_string(t1 / 1000.0).c_str());
    std::fprintf(out, "T2 开始初始化: %s\n", t2 < 0 ? "(未到)" : std::to_string(t2 / 1000.0).c_str());
    std::fprintf(out, "就绪       : %s\n", rd < 0 ? "(未就绪)" : std::to_string(rd / 1000.0).c_str());
    std::fprintf(out, "当前阶段   : %s\n", InitStageName(g_initStage.load()));
    std::fprintf(out, "距 T2      : %.0f ms（超时阈值 %lld ms）\n", InitSinceT2(), kInitTimeoutMs);
    std::fprintf(out, "计数器     : 收到=%lld 解码=%lld 显示=%lld 遮挡=%lld 不可见跳过=%lld（就绪口径 = 解码>0）\n",
                 g_videoFrames.load(), g_framesDecoded.load(), g_framesPresented.load(),
                 g_framesOccluded.load(), g_framesNotShown.load());
    std::fprintf(out, "可见性     : visible=%d（0=窗口最小化/客户区为 0，只影响显示，不影响就绪）\n",
                 g_visible.load());
    std::fprintf(out, "队列       : 深度 %d / 峰值 %d\n", g_qDepth.load(), g_qPeak.load());
    std::fprintf(out, "线程数     : %d\n", CurrentThreadCount());
    {
        std::lock_guard<std::mutex> g(g_gpuInfoMu);
        if (g_gpuName.empty()) {
            std::fprintf(out, "使用中 GPU : (还没选出来)\n");
        } else {
            std::fprintf(out, "使用中 GPU : %s  LUID=%08X:%08X  VRAM=%u MB  vendor=0x%04X\n",
                         g_gpuName.c_str(), g_gpuLuidHigh, g_gpuLuidLow, g_gpuVramMb, g_gpuVendor);
            std::fprintf(out, "adapter 一致性: 渲染器与解码器都从这个 Gpu 取设备，LUID 相同\n");
        }
    }
    std::fprintf(out, "---- DXGI 适配器 / 输出 / 当前模式 ----\n");
    IDXGIFactory1* f = nullptr;
    if (SUCCEEDED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), (void**)&f)) && f) {
        for (unsigned i = 0;; ++i) {
            IDXGIAdapter1* a = nullptr;
            if (f->EnumAdapters1(i, &a) != S_OK || !a) break;
            DXGI_ADAPTER_DESC1 ad{};
            if (a->GetDesc1(&ad) == S_OK) {
                std::fprintf(out, "adapter[%u] \"%s\" vendor=0x%04X device=0x%04X vram=%uMB "
                                  "luid=%08X:%08X flags=0x%X\n",
                             i, sml::Utf8FromWide(ad.Description).c_str(), ad.VendorId, ad.DeviceId,
                             (unsigned)(ad.DedicatedVideoMemory / (1024 * 1024)),
                             (unsigned)ad.AdapterLuid.HighPart, (unsigned)ad.AdapterLuid.LowPart,
                             ad.Flags);
            }
            for (unsigned j = 0;; ++j) {
                IDXGIOutput* o = nullptr;
                if (a->EnumOutputs(j, &o) != S_OK || !o) break;
                DXGI_OUTPUT_DESC od{};
                if (o->GetDesc(&od) == S_OK) {
                    const std::string dev = sml::Utf8FromWide(od.DeviceName);
                    DEVMODEW dm{};
                    dm.dmSize = sizeof(dm);
                    const bool haveMode = EnumDisplaySettingsW(od.DeviceName, ENUM_CURRENT_SETTINGS, &dm) != 0;
                    std::fprintf(out, "  output[%u] %s monitor=%p rect=(%ld,%ld)-(%ld,%ld) attached=%d"
                                      " 当前模式=%ux%u@%uHz\n",
                                 j, dev.c_str(), (void*)od.Monitor, od.DesktopCoordinates.left,
                                 od.DesktopCoordinates.top, od.DesktopCoordinates.right,
                                 od.DesktopCoordinates.bottom, (int)od.AttachedToDesktop,
                                 haveMode ? dm.dmPelsWidth : 0, haveMode ? dm.dmPelsHeight : 0,
                                 haveMode ? dm.dmDisplayFrequency : 0);
                }
                o->Release();
            }
            a->Release();
        }
        f->Release();
    } else {
        std::fprintf(out, "(CreateDXGIFactory1 失败)\n");
    }
    /* 0.3-36：自检。以后再遇到「看着像 A 其实是 B」的现场，先看这一行就能分清是打点错还是分类错。 */
    std::fprintf(out, "consistency: %s\n",
                 InitConsistency(g_session.load(), t1, t2, rd).c_str());
    std::fprintf(out, "===== end dump =====\n");
    std::fflush(out);
}

static void InitWatchdogLoop(double t2) {
    bool fired = false;
    while (!g_watchStop.load()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        if (g_watchStop.load()) return;
        if (g_framesDecoded.load() > 0) return;  // 解码出帧 = 就绪（显示与否不参与），看门狗收工
        const double el = (double)NowMs() - t2;
        if (!fired && el >= (double)kInitTimeoutMs) {
            fired = true;
            g_initTimeout.store(true);
            /* 超时必须说清是哪一段断的（0.3-24 T2.3，0.3-36 分层）：
               第一层 会话没建立 -> no_session   （连不上主机 / RTSP 没建起来，跟视频无关）
               第二层 会话已建、一个视频包都没收到 -> no_data（视频数据没到）
               第三层 包到了、解码器一帧没吐出 -> no_decode（解码器/参数集）
               第四层 其余 -> timeout_15s */
            const long long recv = g_videoFrames.load();
            const long long dec = g_framesDecoded.load();
            const int sess = g_session.load();
            const char* detail;
            const char* why;
            if (!g_replayMode.load() && sess != kSessEstablished) {
                detail = "no_session";
                why = "会话没建立：RTSP 没连上主机（IP/端口/主机服务/配对），不是视频没到 —— "
                      "先查能不能连上主机，别先查网速";
            } else if (recv <= 0) {
                detail = "no_data";
                why = "视频数据没到：RTSP 会话已建立，但一个视频包都没收到（主机没发，或 UDP 47998/47999 被挡）；"
                      "若上面「卡在」不是「等待首帧」，说明初始化在更早阶段就停住了，不是解码问题";
            } else if (dec <= 0) {
                detail = "no_decode";
                why = "解码没出帧：视频包收到了，但解码器一帧都没吐出来（解码器初始化/参数集问题）";
            } else {
                detail = "timeout_15s";
                why = "15 秒内没完成初始化";
            }
            std::printf("\n[init] 画面初始化失败：卡在「%s」，%.1f 秒仍没有解码出第 1 帧\n"
                        "[init] 原因：%s\n"
                        "[init] 计数器：收到=%lld 解码=%lld 显示=%lld 遮挡=%lld 不可见跳过=%lld visible=%d\n",
                        InitStageName(g_initStage.load()), el / 1000.0, why, recv, dec,
                        g_framesPresented.load(), g_framesOccluded.load(), g_framesNotShown.load(),
                        g_visible.load());
            DumpInitContext(detail, stdout);
            char name[128];
            std::snprintf(name, sizeof(name), "init-timeout-%lu.txt",
                          (unsigned long)GetCurrentProcessId());
            if (FILE* f = std::fopen(name, "w")) {
                DumpInitContext(detail, f);
                std::fclose(f);
                std::printf("[init] 现场已写到 %s\n", name);
            }
            std::printf("SMLINIT result=failed stage=%d detail=%s recv=%lld dec=%lld\n",
                        g_initStage.load(), detail, recv, dec);
            std::fflush(stdout);
            g_quit.store(true);  // 让主循环退出，交给上层决定重试
        }
        if (el >= (double)kInitHardMs) {
            std::printf("[init] 主线程 %.1f 秒仍未退出，强制结束（退出码 20）\n", el / 1000.0);
            std::fflush(stdout);
            ExitProcess(20);
        }
    }
}

static void InitWatchStop() {
    g_watchStop.store(true);
    if (g_watchThread.joinable()) g_watchThread.join();
}
static void InitWatchStart(double t2) {
    InitWatchStop();
    g_watchStop.store(false);
    g_watchThread = std::thread([t2] { InitWatchdogLoop(t2); });
}

/* 0.3-36：会话没建起来时的统一上报。以前这条路一声不响就以 1 退出，
   上层只能拿到退出码、套不到原因分类。现在给 no_session + 一份本地 dump。 */
static void ReportNoSession(const char* why) {
    SessionSet(kSessFailed, why);
    DumpInitContext("no_session", stdout);
    char name[128];
    std::snprintf(name, sizeof(name), "init-timeout-%lu.txt", (unsigned long)GetCurrentProcessId());
    if (FILE* f = std::fopen(name, "w")) {
        DumpInitContext("no_session", f);
        std::fclose(f);
        std::printf("[init] 现场已写到 %s\n", name);
    }
    std::printf("SMLINIT result=failed stage=%d detail=no_session recv=0 dec=0\n",
                g_initStage.load());
    std::fflush(stdout);
}

// 0.3-06l V6b V2：首声证据。会话就绪时打一次、退出时打一次，字段固定：
// audio=active|none / first_packet_ms / first_play_ms / last_packet_ms。
// 「首包」不等于「首声」：包到了只说明数据在走，要等解码后真写进声卡才算听见。
// 两个时刻分开写，没发生的那一段如实留 -1，不用任何一个去冒充另一个。
static void PrintAudioEvidence(const char* where) {
    std::printf("[audio] where=%s audio=%s first_packet_ms=%lld first_play_ms=%lld last_packet_ms=%lld\n",
                where, sml::AudioActive() ? "active" : "none", sml::AudioFirstPacketMs(),
                sml::AudioFirstPlayMs(), sml::AudioLastPacketMs());
    std::fflush(stdout);
}

static HWND CreateStressWindow() {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"SunMoonLinkInitStress";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassExW(&wc);
    HWND h = CreateWindowExW(0, wc.lpszClassName, L"SunMoonLink init-stress", WS_OVERLAPPEDWINDOW,
                             80, 80, 1280, 720, nullptr, nullptr, wc.hInstance, nullptr);
    if (h) {
        ShowWindow(h, SW_SHOWNOACTIVATE);
        UpdateWindow(h);
    }
    return h;
}

static BOOL WINAPI CtrlHandler(DWORD type) {
    if (type == CTRL_C_EVENT || type == CTRL_BREAK_EVENT || type == CTRL_CLOSE_EVENT) {
        std::printf("\n收到中断信号，正在停止 ...\n");
        std::fflush(stdout);
        g_quit = true;
        return TRUE;
    }
    return FALSE;
}

// ------------------------------------------------------------------ helpers

static std::string XmlTag(const std::string& xml, const char* tag) {
    std::string open = std::string("<") + tag + ">";
    size_t a = xml.find(open);
    if (a == std::string::npos) return std::string();
    a += open.size();
    std::string close = std::string("</") + tag + ">";
    size_t b = xml.find(close, a);
    if (b == std::string::npos) return std::string();
    return xml.substr(a, b - a);
}

static bool XmlTagHex(const std::string& xml, const char* tag, Bytes* out) {
    std::string h = XmlTag(xml, tag);
    if (h.empty()) return false;
    return HexDecode(h, out);
}

static std::string ErrText(const HttpResponse& r) {
    if (!r.err.empty()) return r.err;
    return "HTTP " + std::to_string(r.status);
}

static std::string FormatName(int fmt) {
    switch (fmt) {
        case VIDEO_FORMAT_H264: return "H.264";
        case VIDEO_FORMAT_H264_HIGH8_444: return "H.264 4:4:4";
        case VIDEO_FORMAT_H265: return "HEVC";
        case VIDEO_FORMAT_H265_MAIN10: return "HEVC Main10";
        case VIDEO_FORMAT_H265_REXT8_444: return "HEVC 4:4:4";
        case VIDEO_FORMAT_H265_REXT10_444: return "HEVC 4:4:4 10bit";
        case VIDEO_FORMAT_AV1_MAIN8: return "AV1";
        case VIDEO_FORMAT_AV1_MAIN10: return "AV1 Main10";
        case VIDEO_FORMAT_AV1_HIGH8_444: return "AV1 4:4:4";
        case VIDEO_FORMAT_AV1_HIGH10_444: return "AV1 4:4:4 10bit";
        default: return "unknown";
    }
}

static std::string LocalAppDataDir() {
    const char* base = std::getenv("LOCALAPPDATA");
    if (!base || !*base) base = "C:\\";
    std::string dir = base;
    dir += "\\SunMoonLink";
    return dir;
}

static std::string UniqueId(const std::string& dir) {
    const std::string path = dir + "\\client.uid";
    FILE* f = std::fopen(path.c_str(), "rb");
    if (f) {
        char buf[64] = {0};
        if (std::fread(buf, 1, sizeof(buf) - 1, f) > 0) {
            std::fclose(f);
            std::string uid(buf);
            while (!uid.empty() && (uid.back() == '\n' || uid.back() == '\r' || uid.back() == ' ')) uid.pop_back();
            if (uid.size() >= 8) return uid;
        } else {
            std::fclose(f);
        }
    }
    // Persisted per-install id: Sunshine keys paired devices by uniqueid, so we must not reuse
    // Moonlight's placeholder "0123456789ABCDEF" (that would overwrite the existing pairing).
    std::string uid = RandomHex(8);
    // 全新安装第一次跑时这个目录还不存在，直接 fopen 会失败：uid 只留在内存里，证书 CN 却用它，
    // 下次启动又能读不到文件、生成另一个 uid，于是 CN 和 uid 永远对不上、直接卡死在身份初始化。
    // 所以先建目录；写完就落盘，别等进程正常退出。
    std::error_code ec;
    std::filesystem::create_directories(dir, ec);
    FILE* w = std::fopen(path.c_str(), "wb");
    if (w) {
        std::fwrite(uid.data(), 1, uid.size(), w);
        std::fflush(w);
        std::fclose(w);
    }
    return uid;
}

// ------------------------------------------------------------------ local management API (47990)

// 0.3-10/0.3-11: the host's management listener answers only on this machine and authenticates
// callers with X-Sunshine-Local-Token (the content of config\local-auth.token), not HTTP Basic and
// not a web session. Everything here stays optional: when the target is another machine there is
// no token to use — the pair request is approved on the host itself, exactly as before.

// The management port is fixed: a shipped host binds 127.0.0.1:47990 and nothing else.
static const int kManagementPort = 47990;

struct LocalAuth {
    bool local = false;        // 目标就是本机（127.0.0.1 / ::1 / localhost）
    std::string tokenPath;     // 只用于错误信息；文件内容绝不打印、绝不进 URL
    std::string token;         // 令牌内容本身：不进日志、不进证据
    std::string error;         // 读不到时的可读原因（缺失 / 权限不足 / 空文件）
    bool enabled() const { return local && !token.empty(); }
};

static bool HostIsThisMachine(const std::string& host) {
    return host == "127.0.0.1" || host == "localhost" || host == "::1";
}

// Where the host keeps its config folder. --state names the file the host itself uses, so its
// folder is the host's config folder; without it we fall back to the installed layout.
static std::string HostConfigDir(const std::string& statePath) {
    if (!statePath.empty()) {
        const std::size_t slash = statePath.find_last_of("\\/");
        if (slash != std::string::npos && slash > 0) return statePath.substr(0, slash);
    }
    const char* pf = std::getenv("ProgramFiles");
    if (pf && *pf) return std::string(pf) + "\\SunMoonLink\\config";
    return std::string();
}

// Reads the host's local token. Never prints its content: only the path and a reason.
static LocalAuth ResolveLocalAuth(const std::string& host, const std::string& statePath) {
    LocalAuth auth;
    auth.local = HostIsThisMachine(host);
    if (!auth.local) return auth;   // 跨机不给后门：不读对方机器上的任何东西

    const std::string dir = HostConfigDir(statePath);
    if (dir.empty()) {
        auth.error = "找不到主机配置目录（没有 --state，也没有 ProgramFiles）";
        return auth;
    }
    auth.tokenPath = dir + "\\local-auth.token";

    errno = 0;
    std::FILE* f = std::fopen(auth.tokenPath.c_str(), "rb");
    if (!f) {
        const int e = errno;
        if (e == EACCES) auth.error = "本地令牌读不到（权限不足）：" + auth.tokenPath;
        else if (e == ENOENT) auth.error = "本地令牌文件缺失：" + auth.tokenPath;
        else auth.error = "本地令牌打不开（errno " + std::to_string(e) + "）：" + auth.tokenPath;
        return auth;
    }
    std::string raw;
    char buf[512];
    std::size_t n = 0;
    while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) raw.append(buf, n);
    std::fclose(f);
    while (!raw.empty() && (raw.back() == '\n' || raw.back() == '\r' || raw.back() == ' ' || raw.back() == '\t')) raw.pop_back();
    std::size_t start = 0;
    while (start < raw.size() && (raw[start] == ' ' || raw[start] == '\t')) ++start;
    raw = raw.substr(start);
    if (raw.empty()) {
        auth.error = "本地令牌文件是空的：" + auth.tokenPath;
        return auth;
    }
    auth.token = raw;
    return auth;
}

static HttpResponse LocalApiCall(const LocalAuth& auth, const std::string& path,
                                 const std::string& method = "GET",
                                 const std::string& body = std::string(), int timeoutMs = 15000) {
    const std::string hdr = "X-Sunshine-Local-Token: " + auth.token + "\r\n";
    return HttpTlsRequest("127.0.0.1", kManagementPort, path, std::string(), std::string(), timeoutMs,
                          method, body, hdr);
}

// B4: each failure mode gets its own sentence. Never collapse to "配对失败" and never echo the token.
static std::string LocalApiFailure(const HttpResponse& r) {
    if (r.status == 401) return "本机管理面拒绝了令牌（401）：令牌已轮换或与本机不匹配";
    if (r.status == 403) return "本机管理面拒绝了这次请求（403）";
    if (r.status == 0) return "本机管理面 47990 无响应：" + (r.err.empty() ? std::string("超时") : r.err);
    std::string s = "本机管理面返回 HTTP " + std::to_string(r.status);
    if (!r.body.empty()) s += "：" + r.body.substr(0, 80);
    return s;
}

static std::string JsonEscape(const std::string& in) {
    std::string out;
    for (char c : in) {
        if (c == '"' || c == '\\') { out.push_back('\\'); out.push_back(c); }
        else if (static_cast<unsigned char>(c) < 0x20) out.push_back(' ');
        else out.push_back(c);
    }
    return out;
}

// 0.7-C C1：/launch 查询参数编码（display_name=<device_id>，device_id 形如 {guid} 含花括号）。
static std::string UrlEncode(const std::string& in) {
    static const char* kHex = "0123456789ABCDEF";
    std::string out;
    out.reserve(in.size() * 3);
    for (unsigned char c : in) {
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
            c == '-' || c == '_' || c == '.' || c == '~') {
            out.push_back(static_cast<char>(c));
        } else {
            out.push_back('%');
            out.push_back(kHex[c >> 4]);
            out.push_back(kHex[c & 15]);
        }
    }
    return out;
}

// 主机的 JSON 不一定紧凑（有的路径会带空格和换行），比对前先把空白去掉，
// 否则 {"status": true} 会被当成「没看懂的响应」一直重试到超时。
static std::string CompactJson(const std::string& in) {
    std::string out;
    out.reserve(in.size());
    for (char c : in) {
        if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
        out.push_back(c);
    }
    return out;
}

// Feeds our PIN into the pending /pair session through the same backend the host's PIN page uses.
// Runs while the pair request is open, so it waits for the session to exist instead of firing once.
static bool ApproveLocalPin(const std::string& pin, const std::string& name, const LocalAuth& auth,
                            std::string* why) {
    const std::string body = "{\"pin\":\"" + JsonEscape(pin) + "\",\"name\":\"" + JsonEscape(name) + "\"}";
    // 本机回环，登记 pending 会话是毫秒级的事；10 秒还递不进去就是真失败，不陪着主机的
    // 120 秒批准窗口干等。
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    std::string last = "没有拿到本机管理面的响应";
    while (std::chrono::steady_clock::now() < deadline) {
        auto r = LocalApiCall(auth, "/api/pin", "POST", body, 5000);
        const std::string compact = CompactJson(r.body);
        // 主机这边 status 有时是布尔、有时是字符串，两种都算成功。
        if (r.Ok() && (compact.find("\"status\":true") != std::string::npos ||
                       compact.find("\"status\":\"true\"") != std::string::npos)) return true;
        if (r.Ok() && (compact.find("\"status\":false") != std::string::npos ||
                       compact.find("\"status\":\"false\"") != std::string::npos)) {
            // 会话还没登记好就会是 false，稍后重试；真正的 PIN 错误会在最后一轮留下原因。
            last = "主机拒绝了 PIN";
            const std::size_t p = compact.find("\"error\":\"");
            if (p != std::string::npos) {
                const std::size_t s = p + 9;
                const std::size_t e = compact.find('"', s);
                if (e != std::string::npos) last = "主机拒绝了 PIN：" + compact.substr(s, e - s);
            }
        }
        else if (r.status == 401 || r.status == 403) { *why = LocalApiFailure(r); return false; }
        else last = LocalApiFailure(r);
        std::this_thread::sleep_for(std::chrono::milliseconds(600));
    }
    *why = last;
    return false;
}

static std::string DeviceName() {
    char name[MAX_COMPUTERNAME_LENGTH + 1] = {0};
    DWORD len = sizeof(name);
    std::string base = GetComputerNameA(name, &len) ? std::string(name, len) : std::string("PC");
    return "SunMoonLink-" + base;
}

// Removes a registration from the host by device name: GET /api/clients/list, find our entry,
// then POST /api/clients/unpair {"uuid":..}. Called on the pairing failure path, so a failed
// attempt does not leave a ghost "paired device" behind (Sunshine's step 4 already stored it).
// Only possible on this machine: the removal needs the host's own local token.
static bool UnpairByName(const LocalAuth& auth, const std::string& deviceName, bool verbose) {
    if (!auth.enabled() || deviceName.empty()) return false;
    auto list = LocalApiCall(auth, "/api/clients/list");
    if (!list.Ok()) {
        if (verbose) std::printf("  /api/clients/list 失败（%s），没法按名字解绑\n", ErrText(list).c_str());
        return false;
    }
    const size_t p = list.body.find("\"name\":\"" + deviceName + "\"");
    if (p == std::string::npos) {
        if (verbose) std::printf("  主机上没有以 %s 登记的记录，不需要解绑\n", deviceName.c_str());
        return false;
    }
    const size_t uk = list.body.find("\"uuid\":\"", p);
    if (uk == std::string::npos) return false;
    const size_t vs = uk + 8;
    const size_t ve = list.body.find('"', vs);
    if (ve == std::string::npos) return false;
    const std::string uuid = list.body.substr(vs, ve - vs);
    auto res = LocalApiCall(auth, "/api/clients/unpair", "POST", "{\"uuid\":\"" + uuid + "\"}");
    if (verbose) {
        std::printf("  解绑主机上的登记记录 %s（uuid=%s）-> status=%d body=%s\n", deviceName.c_str(),
                    uuid.c_str(), res.status, res.body.substr(0, 60).c_str());
        std::fflush(stdout);
    }
    return res.Ok();
}

// ------------------------------------------------------------------ callbacks

// 输入泵指针：断流回调要把"按下的键"补松，必须在回调之前就可见。
// 0.6-B1：配置意图（主进程 stdin 可能早于 InputPump 创建就到达，先存这里，构造后灌进去）
static std::atomic<int> g_mouseModeWant{0};   // 0=smart 1=host(被控端/绝对) 2=client(主控端/相对)
static std::atomic<int> g_sysKeysWant{0};     // 0=CSK_OFF 1=CSK_FULLSCREEN 2=CSK_ALWAYS
static std::atomic<bool> g_chromeOverWant{false};
static std::atomic<int> g_appKindWant{(int)sml::InputPump::AppKind::Unknown};

static std::atomic<sml::InputPump*> g_inputPump{nullptr};
// 0.6-B2：仅观看标志（供手柄线程与键鼠同口径零注入）与手柄四开关意图（主进程 stdin 早到先存这里）
static std::atomic<bool> g_watchOnly{false};
// 0.10 卡5：菜单闸（与 g_watchOnly 完全独立并存，互不覆盖；stdin `menugate 1/0`）。
// 置顶菜单打开期间为真：键鼠/手柄一个包不发，仅本闸内第一次「点在画面上的左键按下」打印一行 UIMENU down。
static std::atomic<bool> g_menuGate{false};
static std::atomic<bool> g_padMultiWant{true};
static std::atomic<bool> g_padSwapWant{false};
static std::atomic<bool> g_padBgWant{false};
static std::atomic<bool> g_padMouseWant{true};
static void ApplyGamepadWants() {
    sml::GamepadSetConfig(g_padMultiWant.load(), g_padSwapWant.load(),
                          g_padBgWant.load(), g_padMouseWant.load());
}

static void OnStageStarting(int stage) {
    std::printf("  [stage] %-20s ...\n", LiGetStageName(stage));
    std::fflush(stdout);
}
static void OnStageComplete(int stage) {
    std::printf("  [stage] %-20s OK\n", LiGetStageName(stage));
    std::fflush(stdout);
}
static void OnStageFailed(int stage, int errorCode) {
    std::printf("  [stage] %-20s FAILED (code %d)\n", LiGetStageName(stage), errorCode);
    std::fflush(stdout);
}
static void OnConnectionStarted(void) {
    g_connected = true;
    std::printf("\n连接已建立，等待视频流 ...\n");
    std::fflush(stdout);
}
static void OnConnectionTerminated(int errorCode) {
    g_connected = false;
    /* 0.3-06l V6b-5 取证行：库把 Sunshine 的 0x80030023（NVST_DISCONN_SERVER_TERMINATED_CLOSED，
       源码注释即 graceful termination）折成 ML_ERROR_GRACEFUL_TERMINATION=0，所以这里只如实标注
       kind，不参与任何判定 —— 是「应用被关」还是「服务重启导致的断链」由主进程按 47989 探活后归因。
       下面那行「连接断开 (code N)」是主进程/验收脚本的既有解析口径，一个字都不动。 */
    std::printf("\n[SMLTerm] kind=%s code=%d\n连接断开 (code %d)\n",
                errorCode == 0 ? "graceful" : "other", errorCode, errorCode);
    std::fflush(stdout);
    // 断流补全抬起：按住键的这段时间客户端一个包都不发，主机就会一直按着那个键。
    // 这里只递标志，由 input 线程把按下的键和鼠标按钮各补一个 UP（控制通道若已死，包也送不出去，
    // 但没法做得更好；通道还活着就能救回来）。
    if (sml::InputPump* p = g_inputPump.load()) p->RequestReleaseAll(true);
}
static void OnLogMessage(const char* format, ...) {
    va_list args;
    va_start(args, format);
    std::printf("    ml: ");
    std::vprintf(format, args);
    std::fflush(stdout);
    va_end(args);
}
// 0.6-B2：主机 → 手柄回传回调（震动 / 扳机震动 / 传感器开关 / LED / 自适应扳机）
static void OnRumble(unsigned short controllerNumber, unsigned short lowFreqMotor, unsigned short highFreqMotor) {
    sml::GamepadOnRumble(controllerNumber, lowFreqMotor, highFreqMotor);
}
static void OnRumbleTriggers(unsigned short controllerNumber, unsigned short leftTriggerMotor, unsigned short rightTriggerMotor) {
    sml::GamepadOnRumbleTriggers(controllerNumber, leftTriggerMotor, rightTriggerMotor);
}
static void OnSetMotionEventState(unsigned short controllerNumber, unsigned char motionType, unsigned short reportRateHz) {
    sml::GamepadOnSetMotionEventState(controllerNumber, motionType, reportRateHz);
}
static void OnSetControllerLED(unsigned short controllerNumber, unsigned char r, unsigned char g, unsigned char b) {
    sml::GamepadOnSetControllerLED(controllerNumber, r, g, b);
}
static void OnSetAdaptiveTriggers(unsigned short controllerNumber, unsigned char eventFlags, unsigned char typeLeft, unsigned char typeRight, unsigned char* left, unsigned char* right) {
    sml::GamepadOnSetAdaptiveTriggers(controllerNumber, eventFlags, typeLeft, typeRight, left, right);
}

// 协商出来的视频格式（DrSetup 里记下），解码器的 AVCodecID 由它决定：H.264/HEVC/AV1 三选一。
static std::atomic<int> g_negVideoFormat{0};

static AVCodecID CodecIdFromFormat(int fmt) {
    switch (fmt) {
        case VIDEO_FORMAT_H265:
        case VIDEO_FORMAT_H265_MAIN10:
        case VIDEO_FORMAT_H265_REXT8_444:
        case VIDEO_FORMAT_H265_REXT10_444:
            return AV_CODEC_ID_HEVC;
        case VIDEO_FORMAT_AV1_MAIN8:
        case VIDEO_FORMAT_AV1_MAIN10:
        case VIDEO_FORMAT_AV1_HIGH8_444:
        case VIDEO_FORMAT_AV1_HIGH10_444:
            return AV_CODEC_ID_AV1;
        case VIDEO_FORMAT_H264:
        case VIDEO_FORMAT_H264_HIGH8_444:
            return AV_CODEC_ID_H264;
        default:
            return AV_CODEC_ID_H264;
    }
}

static int DrSetup(int videoFormat, int width, int height, int redrawRate, void* /*ctx*/, int /*flags*/) {
    g_negVideoFormat = videoFormat;
    g_av1Stream = CodecIdFromFormat(videoFormat) == AV_CODEC_ID_AV1;
    std::printf("\n协商结果: %dx%d %dfps %s 请求 %d kbps（主机侧视频上限 %d kbps）\n", width, height,
                redrawRate, FormatName(videoFormat).c_str(), g_bitrate, g_videoCapKbps);
    std::fflush(stdout);
    return 0;
}
static void DrStart(void) {}
static void DrStop(void) {}
static void DrCleanup(void) {}

// Phase C: the stream is copied into a small queue here (moonlight owns the buffers and frees
// them as soon as we return) and decoded/presented on the window thread. No IO in this path.
// Walks an Annex-B access unit and copies out the SPS/PPS NAL units (start code included).
// bufferType alone is not enough: a parameter set that shares a buffer with slice data is
// tagged PICDATA by the depacketizer, and Sunshine does ship in-band SPS/PPS when it rebuilds
// the encoder (resolution change). Scanning the bytes covers both packing styles.
static void ScanParamSets(const std::vector<unsigned char>& au, std::vector<unsigned char>* sps,
                          std::vector<unsigned char>* pps, bool hevc) {
    const size_t n = au.size();
    size_t i = 0;
    while (i + 3 < n) {
        size_t sc = 0;
        if (au[i] == 0 && au[i + 1] == 0 && au[i + 2] == 1) {
            sc = 3;
        } else if (i + 4 <= n && au[i] == 0 && au[i + 1] == 0 && au[i + 2] == 0 && au[i + 3] == 1) {
            sc = 4;
        }
        if (!sc) {
            ++i;
            continue;
        }
        const size_t start = i;
        const size_t hdr = i + sc;
        // 0.3-06x：HEVC 的 NAL 头是 2 字节，类型在 (b0>>1)&0x3F（VPS=32 / SPS=33 / PPS=34）。
        // 拿 H.264 的 b0&0x1F 去读 HEVC，IDR 切片（VCL type 19，首字节 0x27）会正好命中 7，
        // 于是每个关键帧都被当成"新 SPS"，AMF 的 GOP 240 就表现成每 4 秒重开一次解码器
        // （日志里 SPS 0 B / PPS 16739 B 就是整个 AU 被误当参数集的结果）。
        const int type = hevc ? ((au[hdr] >> 1) & 0x3F) : (au[hdr] & 0x1F);
        i = hdr + (hevc ? 2 : 1);  // HEVC 的 NAL 头占 2 字节，跳过时一起跨过
        size_t end = n;
        while (i + 3 <= n) {
            if (au[i] == 0 && au[i + 1] == 0 &&
                (au[i + 2] == 1 || (i + 4 <= n && au[i + 2] == 0 && au[i + 3] == 1))) {
                end = i;
                break;
            }
            ++i;
        }
        if (hevc) {
            if (type == 33) {
                sps->assign(au.begin() + start, au.begin() + end);
            } else if (type == 34) {
                pps->assign(au.begin() + start, au.begin() + end);
            }
        } else {
            if (type == 7) {
                sps->assign(au.begin() + start, au.begin() + end);
            } else if (type == 8) {
                pps->assign(au.begin() + start, au.begin() + end);
            }
        }
    }
}

// 0.3-12：SPS 语义比较。
// 为什么不能比字节：丢包后客户端请求 IDR，主机会把 SPS/PPS 跟着重发；25% 丢包下 AU 组包还会拼出
// 残片，ScanParamSets 有可能把残片当成"新 SPS"，字节每帧都不一样。可解码真正在乎的只有六项：
// profile、level、色度采样、亮度位深、宽、高。字节变了语义没变就只刷新缓存，不许重开解码器。
struct SpsInfo {
    int profileIdc = 0;
    int levelIdc = 0;
    int chromaFormatIdc = 1;  // 缺省 4:2:0
    int bitDepthLuma = 8;
    int width = 0;
    int height = 0;
    bool valid = false;
};

// Exp-Golomb 位读取：SPS 字段全是变长码，按固定宽度读一定错位。
struct SpsBitReader {
    const unsigned char* p;
    size_t n;
    size_t bit;
    SpsBitReader(const unsigned char* d, size_t len) : p(d), n(len), bit(0) {}
    bool ReadBits(int count, unsigned int* out) {
        if (count < 1 || count > 32) return false;
        unsigned int v = 0;
        for (int i = 0; i < count; ++i) {
            const size_t byte = bit >> 3;
            if (byte >= n) return false;
            v = (v << 1) | ((unsigned int)(p[byte] >> (7 - (bit & 7))) & 1u);
            ++bit;
        }
        *out = v;
        return true;
    }
    bool ReadUe(unsigned int* out) {
        int zeros = 0;
        unsigned int one = 0;
        for (;;) {
            if (!ReadBits(1, &one)) return false;
            if (one) break;
            if (++zeros > 31) return false;  // 残片/越界，直接判不可信
        }
        unsigned int rest = 0;
        if (zeros > 0 && !ReadBits(zeros, &rest)) return false;
        *out = (unsigned int)(((1ull << zeros) - 1) + rest);
        return true;
    }
    bool ReadSe(int* out) {
        unsigned int v = 0;
        if (!ReadUe(&v)) return false;
        *out = (v & 1) ? (int)((v + 1) >> 1) : -(int)(v >> 1);
        return true;
    }
};

static bool SkipScalingList(SpsBitReader* br, int size) {
    int lastScale = 8, nextScale = 8;
    for (int j = 0; j < size; ++j) {
        if (nextScale != 0) {
            int delta = 0;
            if (!br->ReadSe(&delta)) return false;
            nextScale = (lastScale + delta + 256) % 256;
        }
        lastScale = (nextScale == 0) ? lastScale : nextScale;
    }
    return true;
}

static bool IsHighProfile(int profileIdc) {
    switch (profileIdc) {
        case 100: case 110: case 122: case 244: case 44: case 83: case 86:
        case 118: case 128: case 138: case 139: case 134: case 135:
            return true;
        default:
            return false;
    }
}

// 解析失败（越界、宽高为 0 或超过 8192）一律 valid=false，调用方必须回退到旧的重建逻辑；
// 静默跳过会把残片吞掉，画面直接花。
static SpsInfo ParseSps(const std::vector<unsigned char>& nal) {
    SpsInfo si;
    size_t sc = 0;  // 起始码长度
    if (nal.size() >= 4 && nal[0] == 0 && nal[1] == 0 && nal[2] == 0 && nal[3] == 1) {
        sc = 4;
    } else if (nal.size() >= 3 && nal[0] == 0 && nal[1] == 0 && nal[2] == 1) {
        sc = 3;
    }
    if (!sc || nal.size() < sc + 2) return si;

    // 先整段剥掉防竞争字节（00 00 03 -> 00 00），再去读位流；边读边剥会让后面全部错位。
    std::vector<unsigned char> rbsp;
    rbsp.reserve(nal.size());
    for (size_t i = sc + 1; i < nal.size(); ++i) {
        if (nal[i] == 3 && nal[i - 1] == 0 && nal[i - 2] == 0) continue;
        rbsp.push_back(nal[i]);
    }

    SpsBitReader br(rbsp.data(), rbsp.size());
    unsigned int profile = 0, level = 0, read = 0;
    int readSe = 0;
    if (!br.ReadBits(8, &profile)) return si;   // profile_idc
    if (!br.ReadBits(8, &read)) return si;      // constraint_set flags + reserved
    if (!br.ReadBits(8, &level)) return si;     // level_idc
    if (!br.ReadUe(&read)) return si;           // seq_parameter_set_id

    int chromaFormat = 1;
    int bitDepthLuma = 8;
    if (IsHighProfile((int)profile)) {
        unsigned int chroma = 0;
        if (!br.ReadUe(&chroma)) return si;     // chroma_format_idc
        chromaFormat = (int)chroma;
        if (chromaFormat == 3) {
            if (!br.ReadBits(1, &read)) return si;  // separate_colour_plane_flag
        }
        unsigned int depthLuma = 0, depthChroma = 0;
        if (!br.ReadUe(&depthLuma)) return si;     // bit_depth_luma_minus8
        if (!br.ReadUe(&depthChroma)) return si;   // bit_depth_chroma_minus8
        bitDepthLuma = (int)depthLuma + 8;
        if (!br.ReadBits(1, &read)) return si;     // qpprime_y_zero_transform_bypass_flag
        unsigned int scalingPresent = 0;
        if (!br.ReadBits(1, &scalingPresent)) return si;
        if (scalingPresent) {
            const int lists = (chromaFormat != 3) ? 8 : 12;
            for (int i = 0; i < lists; ++i) {
                unsigned int present = 0;
                if (!br.ReadBits(1, &present)) return si;
                if (present && !SkipScalingList(&br, i < 6 ? 16 : 64)) return si;
            }
        }
    }
    if (!br.ReadUe(&read)) return si;           // log2_max_frame_num_minus4
    unsigned int pocType = 0;
    if (!br.ReadUe(&pocType)) return si;        // pic_order_cnt_type
    if (pocType == 0) {
        if (!br.ReadUe(&read)) return si;       // log2_max_pic_order_cnt_lsb_minus4
    } else if (pocType == 1) {
        if (!br.ReadBits(1, &read)) return si;  // delta_pic_order_always_zero_flag
        if (!br.ReadSe(&readSe)) return si;     // offset_for_non_ref_pic
        if (!br.ReadSe(&readSe)) return si;     // offset_for_top_to_bottom_field
        unsigned int cycle = 0;
        if (!br.ReadUe(&cycle)) return si;
        if (cycle > 255) return si;
        for (unsigned int i = 0; i < cycle; ++i) {
            if (!br.ReadSe(&readSe)) return si;
        }
    } else if (pocType > 2) {
        return si;
    }
    if (!br.ReadUe(&read)) return si;           // max_num_ref_frames
    if (!br.ReadBits(1, &read)) return si;      // gaps_in_frame_num_value_allowed_flag
    unsigned int wMbs = 0, hMapUnits = 0, frameMbsOnly = 0;
    if (!br.ReadUe(&wMbs)) return si;           // pic_width_in_mbs_minus1
    if (!br.ReadUe(&hMapUnits)) return si;      // pic_height_in_map_units_minus1
    if (!br.ReadBits(1, &frameMbsOnly)) return si;
    if (!frameMbsOnly) {
        if (!br.ReadBits(1, &read)) return si;  // mb_adaptive_frame_field_flag
    }
    if (!br.ReadBits(1, &read)) return si;      // direct_8x8_inference_flag
    unsigned int cropFlag = 0;
    if (!br.ReadBits(1, &cropFlag)) return si;
    int cropLeft = 0, cropRight = 0, cropTop = 0, cropBottom = 0;
    if (cropFlag) {
        unsigned int v = 0;
        if (!br.ReadUe(&v)) return si; cropLeft = (int)v;
        if (!br.ReadUe(&v)) return si; cropRight = (int)v;
        if (!br.ReadUe(&v)) return si; cropTop = (int)v;
        if (!br.ReadUe(&v)) return si; cropBottom = (int)v;
    }

    // 裁剪单位由色度采样决定：4:2:0 -> 2/2，4:2:2 -> 2/1，4:4:4/单色 -> 1/1。
    // 1080p 的 coded 高度是 1088，不减掉底部裁剪 8 行就会和 ProbeAuSize 的 1080 对不上。
    int subWidth = 1, subHeight = 1;
    if (chromaFormat == 1 || chromaFormat == 2) subWidth = 2;
    if (chromaFormat == 1) subHeight = 2;
    const int cropUnitY = subHeight * (2 - (int)frameMbsOnly);

    const long long w = ((long long)wMbs + 1) * 16 - (long long)(cropLeft + cropRight) * subWidth;
    const long long h = (2 - (long long)frameMbsOnly) * ((long long)hMapUnits + 1) * 16 -
                        (long long)(cropTop + cropBottom) * cropUnitY;
    if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return si;

    si.profileIdc = (int)profile;
    si.levelIdc = (int)level;
    si.chromaFormatIdc = chromaFormat;
    si.bitDepthLuma = bitDepthLuma;
    si.width = (int)w;
    si.height = (int)h;
    si.valid = true;
    return si;
}

static bool SameSps(const SpsInfo& a, const SpsInfo& b) {
    return a.profileIdc == b.profileIdc && a.levelIdc == b.levelIdc &&
           a.chromaFormatIdc == b.chromaFormatIdc && a.bitDepthLuma == b.bitDepthLuma &&
           a.width == b.width && a.height == b.height;
}

static const char* SpsProfileName(int profileIdc) {
    switch (profileIdc) {
        case 66: return "baseline";
        case 77: return "main";
        case 88: return "extended";
        case 100: return "high";
        case 110: return "high10";
        case 122: return "high422";
        case 244: return "high444";
        default: return "profile";
    }
}

// 0.3-17：一个 AU 里到底装了几个画面。
// H.264：一个 picture 由若干 slice 组成，只有每个 picture 的第一个 slice 的 first_mb_in_slice 是 0。
// HEVC：每个 picture 的第一个 slice 的 first_slice_segment_in_pic_flag 是 1；VCL NAL 类型 0..31。
// 只读：跳 start code、看每个 slice NAL 开头那一位，不碰解码器、不碰队列、不改任何分支。
// 返回值：画面个数；纯参数集 AU = 0；看不懂 = -1（不猜）。
static int CountPictures(const std::vector<unsigned char>& au, bool hevc) {
    int pics = 0;
    int slices = 0;
    size_t i = 0;
    while (i + 3 < au.size()) {
        const bool sc3 = au[i] == 0 && au[i + 1] == 0 && au[i + 2] == 1;
        const bool sc4 = i + 4 <= au.size() && au[i] == 0 && au[i + 1] == 0 && au[i + 2] == 0 &&
                         au[i + 3] == 1;
        if (!sc3 && !sc4) {
            ++i;
            continue;
        }
        const size_t hdr = i + (sc3 ? 3 : 4);
        if (hdr >= au.size()) break;
        const int type = hevc ? ((au[hdr] >> 1) & 0x3F) : (au[hdr] & 0x1F);
        size_t j = hdr + 1;  // NAL 结束（下一个 start code）
        while (j + 3 <= au.size()) {
            if (au[j] == 0 && au[j + 1] == 0 &&
                (au[j + 2] == 1 || (j + 4 <= au.size() && au[j + 2] == 0 && au[j + 3] == 1))) {
                break;
            }
            ++j;
        }
        if (hevc) {
            // HEVC 的 NAL 头是 2 字节，slice segment header 从 hdr+2 开始。
            if (type <= 31 && hdr + 2 < au.size()) {  // VCL
                ++slices;
                if (au[hdr + 2] & 0x80) ++pics;  // first_slice_segment_in_pic_flag = 1 -> 新画面
            }
        } else if ((type == 1 || type == 5) && hdr + 1 < au.size()) {
            ++slices;
            if (au[hdr + 1] & 0x80) ++pics;  // first_mb_in_slice == 0 -> 一个新画面
        }
        i = j;
    }
    if (slices == 0) return 0;  // 只带 SPS/PPS/SEI 的 AU，不是一帧
    return pics > 0 ? pics : -1;
}

// One access unit into the decode queue. Shared by the live path (DrSubmit) and the offline
// replay path (--replay), so both go through the same SPS/PPS comparison and rebuild bookkeeping.
// hostMs：0.3-16 主机侧处理耗时（ms），来自帧头扩展；离线回放/主机没给时传 -1（不采样）。
// frameNo：0.3-17 帧序号（主机 RTP 帧索引，回放用文件里的 AU 顺序号）；-1 = 该路没有序号，不判缺帧。
static int SubmitAu(const std::vector<unsigned char>& au, bool key, double hostMs = -1.0,
                    long long frameNo = -1) {
    // 0.3-17：AU 内画面数在锁外先数，解析只读码流。AV1 是 OBU，没有 NAL slice 头，不猜 -> -1。
    const AVCodecID cid = CodecIdFromFormat(g_negVideoFormat.load(std::memory_order_relaxed));
    const int pics = (cid == AV_CODEC_ID_H264) ? CountPictures(au, false)
                      : (cid == AV_CODEC_ID_HEVC) ? CountPictures(au, true)
                                                  : -1;
    // 0.3-02b T01：10s 滑窗统计到达视频字节与最大帧间隔，到点打印 VSTAT；纯观测，不影响入队/解码。
    {
        const long long nowMs = NowMs();
        std::lock_guard<std::mutex> lk(g_vstat.mtx);
        // 0.3-16：主机侧处理只在这里累加（值 0 = 主机没给或重复帧，不采样）。
        LatAdd(g_vstat.host, hostMs);
        if (g_vstat.startMs == 0) {
            g_vstat.startMs = nowMs;
            g_vstat.lastAuMs = nowMs;
            g_vstat.frBase = g_framesDecoded.load();
        }
        g_vstat.bytes += static_cast<long long>(au.size());
        if (g_vstat.lastAuMs > 0) {
            const long long d = nowMs - g_vstat.lastAuMs;
            if (d > g_vstat.maxGapMs) g_vstat.maxGapMs = d;
        }
        g_vstat.lastAuMs = nowMs;
        // 0.3-17：AU 计数 / 合并计数 / 真缺帧。
        if (pics > 0) {
            g_vstat.au++;
            if (pics > 1) g_vstat.mg++;
            g_vstat.picsParsed++;
            g_vstat.picsSum += pics;  // 0.3-15：画面总数累加，mx = picsSum - picsParsed
        } else if (pics < 0) {
            g_vstat.au++;  // 数不出画面（AV1，或 slice 头没读懂）：AU 照数，但不算进 mg 样本
        }  // pics == 0：纯参数集 AU，既不是一帧也不是一个合并单元
        if (frameNo >= 0) {
            if (g_vstat.lastFrameNo >= 0) {
                // 32 位回绕按无符号差算；差值 1 = 相邻正常，>1 = 中间有断档。
                const uint32_t cur = static_cast<uint32_t>(frameNo);
                const uint32_t prev = static_cast<uint32_t>(g_vstat.lastFrameNo);
                const long long d = static_cast<long long>(static_cast<uint32_t>(cur - prev));
                // 差值大到 3000（60fps 下 50 秒）以上不当丢帧，按「序号重来」处理（重连/重开应用）。
                if (d > 1 && d < 3000) g_vstat.lost += d - 1;
            }
            g_vstat.lastFrameNo = frameNo;
        }
        const long long elapsed = nowMs - g_vstat.startMs;
        if (elapsed >= 10000) {
            const long long recvKbps = elapsed > 0 ? g_vstat.bytes * 8 / elapsed : 0;
            // 0.3-16：三段耗时接在同一行、追加在尾部；既有字段顺序不动。
            char hostBuf[64], decBuf[64], queueBuf[64];
            LatTriple(g_vstat.host, hostBuf, sizeof(hostBuf));
            LatTriple(g_vstat.dec, decBuf, sizeof(decBuf));
            LatTriple(g_vstat.queue, queueBuf, sizeof(queueBuf));
            // 0.3-17：帧统计追加在 q 之后。mg 没有样本（AV1 / 一个 AU 都没数出来）时输出 -1。
            // 0.3-15：mx = picsSum - picsParsed，即「合并多出来的帧数」（不是合并 AU 的个数）。
            // 既有字段一律不重排，mx 接在 lost 之后；没有样本时同样输出 -1。
            const long long fr = g_framesDecoded.load() > g_vstat.frBase
                                     ? g_framesDecoded.load() - g_vstat.frBase
                                     : 0;
            const long long mg = g_vstat.picsParsed > 0 ? g_vstat.mg : -1;
            const long long mx = g_vstat.picsParsed > 0 ? (g_vstat.picsSum - g_vstat.picsParsed) : -1;
            const double winFps = elapsed > 0 ? (double) g_vstat.au * 1000.0 / (double) elapsed : 0.0;
            std::printf("VSTAT recv=%lld req=%d err=%lld gap=%lld ses=%lld host=%s dec=%s q=%s "
                        "au=%lld fr=%lld mg=%lld lost=%lld mx=%lld "
                        "收到=%lld 解码=%lld 显示=%lld 队列峰值=%d 帧率=%.1f 分辨率=%dx%d\n",
                        recvKbps, g_videoCapKbps, g_decodeErrs.load(),
                        g_vstat.maxGapMs, g_sessionSeq.load(), hostBuf, decBuf, queueBuf,
                        g_vstat.au, fr, mg, g_vstat.lost, mx,
                        g_videoFrames.load(), g_framesDecoded.load(), g_framesPresented.load(),
                        g_qPeak.load(), winFps, g_resW.load(), g_resH.load());
            // 0.3-41 T0：这一行固定跟在 VSTAT 后面，自检「收到=解码=显示、队列无积压」是否自洽。
            std::printf("consistency: %s\n",
                        (g_framesPresented.load() == g_framesDecoded.load() &&
                         g_qDepth.load() == 0) ? "ok" : "WARN");
            std::fflush(stdout);
            g_vstat.startMs = nowMs;
            g_vstat.bytes = 0;
            g_vstat.maxGapMs = 0;
            g_vstat.lastAuMs = nowMs;
            g_vstat.au = 0;
            g_vstat.mg = 0;
            g_vstat.picsParsed = 0;
            g_vstat.picsSum = 0;
            g_vstat.lost = 0;
            g_vstat.frBase = g_framesDecoded.load();
            LatReset(g_vstat.host);
            LatReset(g_vstat.dec);
            LatReset(g_vstat.queue);
        }
    }
    // 0.10 卡3：1 秒粒度界面统计（独立窗口、独立锁、独立计时/清零；上面 10 秒窗口的既有行一行未改）。
    // 只打印 VSTAT1，不参与任何决策；dec = g_framesDecoded 的 1 秒窗口增量（与 10 秒行 fr 同源）。
    {
        const long long nowMs = NowMs();
        std::lock_guard<std::mutex> lk(g_vstat1.mtx);
        if (g_vstat1.startMs == 0) {
            g_vstat1.startMs = nowMs;
            g_vstat1.frBase = g_framesDecoded.load();
        }
        if (pics > 0) {
            if (pics > 1) g_vstat1.mg++;
            g_vstat1.picsParsed++;
            g_vstat1.picsSum += pics;
        }
        if (frameNo >= 0) {
            if (g_vstat1.lastFrameNo >= 0) {
                const uint32_t cur = static_cast<uint32_t>(frameNo);
                const uint32_t prev = static_cast<uint32_t>(g_vstat1.lastFrameNo);
                const long long d = static_cast<long long>(static_cast<uint32_t>(cur - prev));
                if (d > 1 && d < 3000) g_vstat1.lost += d - 1;
            }
            g_vstat1.lastFrameNo = frameNo;
        }
        const long long elapsed1 = nowMs - g_vstat1.startMs;
        if (elapsed1 >= 1000) {
            const long long dec1 = g_framesDecoded.load() > g_vstat1.frBase
                                       ? g_framesDecoded.load() - g_vstat1.frBase
                                       : 0;
            const long long mg1 = g_vstat1.picsParsed > 0 ? g_vstat1.mg : -1;
            const long long mx1 = g_vstat1.picsParsed > 0 ? (g_vstat1.picsSum - g_vstat1.picsParsed) : -1;
            std::printf("VSTAT1 win=1000 dec=%lld lost=%lld mg=%lld mx=%lld t=%lld\n",
                        dec1, g_vstat1.lost, mg1, mx1, nowMs);
            std::fflush(stdout);
            // 窗口边界按固定 1000ms 步进（不是贴到 nowMs）：否则每个 1 秒窗口都会多吃一个 AU 间隔（约 16ms），
            // 10 个 1 秒窗口累积起来会比 10 秒窗口多算约 0.1 秒的帧，交叉核对会系统性偏大。
            // 长时间无 AU（>2s）时直接重新对齐到当前时刻，避免补打一串。
            g_vstat1.startMs += 1000;
            if (g_vstat1.startMs > nowMs) g_vstat1.startMs = nowMs;
            if (nowMs - g_vstat1.startMs > 2000) g_vstat1.startMs = nowMs;
            g_vstat1.lost = 0;
            g_vstat1.mg = 0;
            g_vstat1.picsParsed = 0;
            g_vstat1.picsSum = 0;
            g_vstat1.frBase = g_framesDecoded.load();
        }
    }
    std::vector<unsigned char> sps, pps;
    // AV1 没有 NAL 参数集：序列头（sequence header OBU）就在访问单元里，FFmpeg 自己会解析。
    // 拿 H.264 的 NAL 类型去扫 AV1 字节会把普通 OBU 误判成"新 SPS"，每帧都重建解码器
    // （实测 20 秒只解出 4 帧）。
    if (!g_av1Stream) {
        // 0.3-06x：HEVC 必须用 HEVC 的 NAL 类型规则扫，否则 IDR 切片会被当成 SPS。
        ScanParamSets(au, &sps, &pps, cid == AV_CODEC_ID_HEVC);
        if (!sps.empty()) g_spsSeen++;
    }

    VideoUnit u;
    u.key = key;
    u.data = au;
    u.enqUs = (double)NowUs();   // 0.3-16：queue 的起点（AU 入队的一刻）

    {
        std::lock_guard<std::mutex> g(g_vmu);
        // Cache parameter sets even when the unit itself is not an IDR: Sunshine may ship them
        // as their own buffer-only units right before the first frame, and dropping those leaves
        // the decoder without SPS/PPS (that is the "Invalid data" failure).
        if (!sps.empty() && (g_sps.size() != sps.size() ||
                             std::memcmp(g_sps.data(), sps.data(), sps.size()) != 0)) {
            // 字节变了才继续查语义：丢包重发/残片都会让字节变，但六项没变就不该重开解码器。
            // 解析不可信（残片、越界、宽高异常）时不能跳过，必须走旧的字节比较逻辑重建。
            const SpsInfo cur = ParseSps(sps);
            const SpsInfo prev = ParseSps(g_sps);
            g_sps = sps;  // 跳过或重建，缓存字节都刷成最新的
            if (cur.valid && prev.valid && SameSps(cur, prev)) {
                // 语义未变：只刷新缓存。带 in-band 参数集的 AU 照常入队，解码器不动。
                g_paramsSkipRebuilds++;
                std::printf("  [跳过重建] 参数集语义未变（%dx%d %s %dbit），仅刷新\n", cur.width,
                            cur.height, SpsProfileName(cur.profileIdc), cur.bitDepthLuma);
                std::fflush(stdout);
            } else {
                u.paramsChanged = true;
                if (std::getenv("SML_DEBUG_SPS")) {
                    std::printf("  [sps] %zu B:", sps.size());
                    for (size_t k = 0; k < sps.size(); ++k) std::printf(" %02X", sps[k]);
                    std::printf("\n");
                    std::fflush(stdout);
                }
            }
        }
        if (!pps.empty() && (g_pps.size() != pps.size() ||
                             std::memcmp(g_pps.data(), pps.data(), pps.size()) != 0)) {
            g_pps = pps;
            u.paramsChanged = true;
        }
        if (key) g_sawIdr = true;
        // Until we have an IDR we cannot decode anything: ask the host for one instead of
        // feeding useless P frames.
        if (!g_sawIdr && !key) {
            if (u.paramsChanged) g_paramsPending = true;  // remember the rebuild for the next unit
            return DR_NEED_IDR;
        }
        if (u.data.empty() || (u.data.size() == sps.size() + pps.size())) {
            if (u.paramsChanged) g_paramsPending = true;
            return DR_OK;  // params only
        }
        if ((int)g_vq.size() >= kMaxQueuedUnits) {
            if (g_vq.front().key) g_sawIdr = false;  // dropped an IDR: re-request a fresh one
            g_vq.pop_front();
            g_unitsDropped++;
        }
        g_vq.push_back(std::move(u));
        // Publish depth for the 5 s stats line: a steady-state depth that keeps climbing means
        // we are falling behind and latency is accumulating.
        const int depth = (int)g_vq.size();
        g_qDepth.store(depth);
        int peak = g_qPeak.load();
        while (depth > peak && !g_qPeak.compare_exchange_weak(peak, depth)) {
        }
    }
    return DR_OK;
}


static int DrSubmit(PDECODE_UNIT du) {
    if (!du) return DR_OK;
    g_lastFrameMs.store(NowMs());   // 心跳只看"有没有帧到"，和下面任何一条丢弃逻辑无关
    if ((du->frameType & FRAME_TYPE_IDR) != 0) g_lastIdrMs.store(NowMs());  // §3.3 收到 IDR 即停重试
    // 0.2-19 步骤1：逐帧到达间隙诊断（>=500ms 即记，供判别编解码侧/链路侧）。
    {
        const long long gapNow = NowMs();
        const long long prevFrame = g_prevFrameMs.load();
        if (prevFrame > 0) {
            const long long gap = gapNow - prevFrame;
            if (gap >= 500) {
                g_gap500Count.fetch_add(1);
                long long mx = g_gapMaxMs.load();
                while (gap > mx && !g_gapMaxMs.compare_exchange_weak(mx, gap)) {}
                std::time_t tt = std::time(nullptr);
                std::tm tmv{};
                localtime_s(&tmv, &tt);
                char tbuf[16];
                std::strftime(tbuf, sizeof(tbuf), "%H:%M:%S", &tmv);
                std::printf("[冻结诊断 %s t=%llds] 帧间隔 %lld ms（>=500ms，累计 %lld 次）\n",
                            tbuf, gapNow / 1000, gap, g_gap500Count.load());
                std::fflush(stdout);
            }
        }
        g_prevFrameMs.store(gapNow);
    }
    g_videoFrames++;
    g_videoBytes += du->fullLength;

    // Repeat-frame detection: build the unit and compare it with the previous one. A few tens of KB
    // per frame is cheap even at 120 fps, and byte identity is the only proof that the host repeated
    // a packet instead of encoding a new picture.
    {
        static thread_local std::vector<unsigned char> prev;
        std::vector<unsigned char> cur;
        cur.reserve((size_t)du->fullLength);
        for (PLENTRY e = du->bufferList; e; e = e->next) {
            if (!e->data || e->length <= 0) continue;
            const unsigned char* p = (const unsigned char*)e->data;
            cur.insert(cur.end(), p, p + e->length);
        }
        if (!prev.empty()) {
            g_pairTotal++;
            if (prev.size() == cur.size()) {
                g_pairSameSize++;
                if (std::memcmp(prev.data(), cur.data(), cur.size()) == 0) g_pairSameBytes++;
            }
        }
        prev.swap(cur);
    }

    if (!g_videoOut.load(std::memory_order_relaxed)) return DR_OK;

    const bool key = (du->frameType & FRAME_TYPE_IDR) != 0;

    std::vector<unsigned char> au;
    for (PLENTRY e = du->bufferList; e; e = e->next) {
        if (!e->data || e->length <= 0) continue;
        const unsigned char* p = (const unsigned char*)e->data;
        au.insert(au.end(), p, p + e->length);
    }
    // 0.3-16：主机把「采集就绪 -> 可发出」写进帧头（1/10 ms 单位）；0 = 主机没给或重复帧，
    // 这种情况不采样（输出 -1），绝不当成「零延迟」。
    const double hostMs =
        du->frameHostProcessingLatency > 0 ? (double)du->frameHostProcessingLatency / 10.0 : -1.0;
    // 0.3-17：帧序号取主机分包的 RTP 帧索引（32 位，会回绕，交给 VSTAT 按无符号差处理）。
    return SubmitAu(au, key, hostMs, (long long)static_cast<uint32_t>(du->frameNumber));
}

// The picture lives in an owned popup pinned onto a slot of the host window (see sml_embed.h).
// There is deliberately no second path: no top-level preview window, no own swapchain host.
static std::atomic<bool> g_ipcQuit{false};

static HCURSOR BlankPictureCursor() {
    static HCURSOR h = nullptr;
    if (!h) {
        BYTE andMask[32 * 32 / 8];
        BYTE xorMask[32 * 32 / 8];
        std::memset(andMask, 0xFF, sizeof(andMask));  // AND=1 / XOR=0 -> 完全透明
        std::memset(xorMask, 0x00, sizeof(xorMask));
        h = CreateCursor(GetModuleHandleW(nullptr), 0, 0, 32, 32, andMask, xorMask);
    }
    return h;
}

static LRESULT CALLBACK PictureWndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
        case WM_CLOSE:  // host window closed / process shutting down
            g_quit = true;
            return 0;
        case WM_MOUSEACTIVATE: {
            // 0.6-B1：改动前 overlay 是 HTTRANSPARENT，点击落在 Electron 主窗；
            // 改成 HTCLIENT 后若让 overlay 自己激活，前景会落到本进程窗口，低级键盘钩子在
            // 同进程目标上收不到输入（实测），系统键捕获会失效。这里把前台还给宿主窗口并
            // 禁止 overlay 激活，既保持 Electron 的输入焦点，也让钩子能正常拦截。
            // 0.6.4-D：不许静默失败——记录 SetForegroundWindow 是否成功；失败时走允许前台的兜底
            // （AllowSetForegroundWindow + AttachThreadInput 附加当前前台线程 + BringWindowToTop）。
            HWND host = GetWindow(hwnd, GW_OWNER);
            if (host && GetForegroundWindow() != host) {
                HWND before = GetForegroundWindow();
                SetLastError(0);
                BOOL direct = SetForegroundWindow(host);
                DWORD directErr = direct ? 0UL : (DWORD)GetLastError();
                if (GetForegroundWindow() == host) {
                    std::printf("  overlay FOCUS: 点击画面取前台 host=%p before=%p 直接SetForegroundWindow=%d(err=%lu) -> after=%p 结果=成功(直接)\n",
                                (void*)host, (void*)before, (int)direct, (unsigned long)directErr,
                                (void*)GetForegroundWindow());
                    std::fflush(stdout);
                } else {
                    AllowSetForegroundWindow(ASFW_ANY);
                    DWORD fgTid = 0;
                    HWND fgNow = GetForegroundWindow();
                    if (fgNow) fgTid = GetWindowThreadProcessId(fgNow, nullptr);
                    const DWORD curTid = GetCurrentThreadId();
                    BOOL attached = FALSE;
                    if (fgTid && fgTid != curTid) attached = AttachThreadInput(curTid, fgTid, TRUE);
                    BringWindowToTop(host);
                    SetLastError(0);
                    BOOL fbSet = SetForegroundWindow(host);
                    DWORD fbErr = fbSet ? 0UL : (DWORD)GetLastError();
                    if (attached) AttachThreadInput(curTid, fgTid, FALSE);
                    const bool fbOk = (GetForegroundWindow() == host);
                    std::printf("  overlay FOCUS: 点击画面取前台 host=%p before=%p 直接SetForegroundWindow=%d(err=%lu) -> 兜底 AllowSetForegroundWindow+AttachThreadInput=%d(fgTid=%lu) SetForegroundWindow=%d(err=%lu) -> after=%p 结果=%s\n",
                                (void*)host, (void*)before, (int)direct, (unsigned long)directErr,
                                (int)(attached != FALSE), (unsigned long)fgTid, (int)fbSet,
                                (unsigned long)fbErr, (void*)GetForegroundWindow(),
                                fbOk ? "成功(兜底)" : "失败");
                    std::fflush(stdout);
                }
            }
            return MA_NOACTIVATE;
        }
        case WM_NCHITTEST: {
            // 0.6-B1：HTTRANSPARENT 的穿透只对同线程窗口有效，跨进程不会把点击交给 Electron 页面
            // （0.6-A 已证）。改成 HTCLIENT 让画面窗自己收点击，再由 InputPump 把画面内左键
            // 通过 uipage 行递给主进程 → sendInputEvent 到页面（既有 pointerdown→renderer.lock IPC）。
            static int hits = 0;
            if (hits < 3) {
                hits++;
                std::printf("  overlay HITTEST: exstyle=0x%08lX -> HTCLIENT（点击转交页面）\n",
                            (unsigned long)GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
                std::fflush(stdout);
            }
            return HTCLIENT;
        }
        case WM_SETCURSOR: {
            if (LOWORD(lp) == HTCLIENT) {
                // 0.6-B1：画面内按窗口隐藏本机光标（三档统一，只留被控端箭头）。
                // 不改系统光标表：窗口销毁/进程被硬杀，光标自动恢复可见。
                if (sml::g_hidePictureCursor.load()) {
                    HCURSOR blank = BlankPictureCursor();
                    SetCursor(blank ? blank : nullptr);
                } else {
                    SetCursor(LoadCursorW(nullptr, IDC_ARROW));
                }
                return TRUE;
            }
            break;
        }
        case WM_ERASEBKGND:
            return 1;  // we own every pixel
        case WM_KEYDOWN:
            if (wp == 'Q' || wp == 'q' || wp == VK_ESCAPE) {
                g_quit = true;
                return 0;
            }
            break;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

// stdin commands from the Electron main process, one per line (ASCII):
//   rect <x> <y> <w> <h>   slot inside the host client area, physical pixels
//   host <hex>             0.11-H 卡9：画面槽改挂新宿主窗口（标签拖出/合回，不重启会话）
//   lock / unlock          enter / leave relative (captured) mode -- 任务 5 的"点卡片"会发这里
//   watch 0 / watch 1      0.2-11 仅观看：1 = 一个输入包都不发（画面照收）
//   audiosink 0 / 1        0.11-E 卡6：本机扬声器出声开关（0=仍解码但不输出，实时生效，不重连）
//   quit                   stop and tear down (0.11-F 卡7：Electron 主进程拉起的会话带 --no-cancel-on-exit，
//                          这里只停本会话、不发 /cancel；/cancel 由主进程按同主机活动会话计数归零后统一发)
// EOF means the parent is gone -> same as quit.
static void IpcReader(sml::EmbedHost* embed) {
    std::string line;
    int lx = -1, ly = -1, lw = -1, lh = -1;
    long long repeat = 0;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line.rfind("rect", 0) == 0) {
            int x = 0, y = 0, w = 0, h = 0;
            if (sscanf_s(line.c_str(), "rect %d %d %d %d", &x, &y, &w, &h) == 4) {
                embed->SetSlot(x, y, w, h);
                if (x != lx || y != ly || w != lw || h != lh) {
                    std::printf("  ipc rect -> %d,%d %dx%d\n", x, y, w, h);
                    std::fflush(stdout);
                    lx = x;
                    ly = y;
                    lw = w;
                    lh = h;
                    repeat = 0;
                } else {
                    ++repeat;
                }
            }
        } else if (line.rfind("host ", 0) == 0) {
            // 0.11-H 卡9：把画面槽/输入的宿主窗口换到另一个 Electron 窗口（标签拖出成独立窗口 / 合回主窗）。
            // 只重绑 owner 与几何参照，解码会话、PID、音频通道都不动。
            unsigned long long nh = 0;
            if (sscanf_s(line.c_str(), "host %llx", &nh) == 1 && nh != 0) {
                HWND nw = (HWND)(uintptr_t)nh;
                const bool ok = embed->RebindHost(nw);
                if (ok) {
                    if (sml::InputPump* p = g_inputPump.load()) p->RebindHost(nw);
                    std::printf("  ipc host -> 0x%llX（画面槽改挂新宿主窗口，解码会话不动）\n", nh);
                } else {
                    std::printf("  ipc host -> 0x%llX 失败（窗口不存在或未创建）\n", nh);
                }
                std::fflush(stdout);
            }
        } else if (line.rfind("lock", 0) == 0) {
            // 0.6.2-D3：保留兼容：页面已不再调用，捕获入口由 core 按档位与 raw 点击决定。
            if (sml::InputPump* p = g_inputPump.load()) {
                p->SetLocked(true);
                std::printf("  ipc lock -> 请求进入捕获锁定（旧相对档兼容位；被控端档绝对加锁只裁剪，主控端档绝对不锁）\n");
                std::fflush(stdout);
            }
        } else if (line.rfind("unlock", 0) == 0) {
            if (sml::InputPump* p = g_inputPump.load()) {
                p->ReleaseLock();
                std::printf("  ipc unlock -> 解除捕获锁定并补松按键（由输入线程放开裁剪、还原本机光标；不置本档释放标志）\n");
                std::fflush(stdout);
            }
        } else if (line.rfind("mouse ", 0) == 0) {
            // 0.6-B1：鼠标三档切换即生效（0=smart 1=host 使用被控端鼠标/绝对加锁 2=client 使用主控端鼠标/绝对不锁）
            int v = 0;
            const char* name = "smart";
            if (line.find("host") != std::string::npos) { v = 1; name = "host(使用被控端鼠标/绝对加锁)"; }
            else if (line.find("client") != std::string::npos) { v = 2; name = "client(使用主控端鼠标/绝对不锁)"; }
            g_mouseModeWant.store(v);
            if (sml::InputPump* p = g_inputPump.load()) p->SetMouseMode((sml::InputPump::MouseMode)v);
            std::printf("  ipc mouse -> %s\n", name);
            std::fflush(stdout);
        } else if (line.rfind("syskeys ", 0) == 0) {
            // 0.6-B1：系统键捕获三态 CSK_OFF / CSK_FULLSCREEN / CSK_ALWAYS
            int v = 0;
            const char* name = "CSK_OFF";
            if (line.find("ALWAYS") != std::string::npos || line.find("always") != std::string::npos) {
                v = 2; name = "CSK_ALWAYS";
            } else if (line.find("FULLSCREEN") != std::string::npos || line.find("fullscreen") != std::string::npos) {
                v = 1; name = "CSK_FULLSCREEN";
            }
            g_sysKeysWant.store(v);
            if (sml::InputPump* p = g_inputPump.load()) p->SetSysKeysMode((sml::InputPump::SysKeysMode)v);
            std::printf("  ipc syskeys -> %s\n", name);
            std::fflush(stdout);
        } else if (line.rfind("chromeover ", 0) == 0) {
            const bool on = line.find('1') != std::string::npos;
            g_chromeOverWant.store(on);
            if (sml::InputPump* p = g_inputPump.load()) p->SetChromeOver(on);
        } else if (line.rfind("watch", 0) == 0) {
            // 0.2-11 仅观看：被控端同时只认一个控制者，没令牌的一方在这一侧自律
            const bool on = line.find('1') != std::string::npos;
            g_watchOnly.store(on);
            if (sml::InputPump* p = g_inputPump.load()) {
                p->SetWatchOnly(on);
            }
            std::printf("  ipc watch -> %s\n", on ? "仅观看（一个输入包都不发）" : "恢复输入");
            std::fflush(stdout);
        } else if (line.rfind("menugate", 0) == 0) {
            // 0.10 卡5：菜单闸（与 watch 是两条独立命令、两个独立位，互不覆盖）
            const bool on = line.find('1') != std::string::npos;
            g_menuGate.store(on);
            if (sml::InputPump* p = g_inputPump.load()) {
                p->SetMenuGate(on);
            }
            std::printf("  ipc menugate -> %s\n",
                        on ? "菜单闸=1（拦截输入，本闸内首击左键只上报 UIMENU down）" : "菜单闸=0（复位菜单闸）");
            std::fflush(stdout);
        } else if (line.rfind("audiosink", 0) == 0) {
            // 0.11-E 卡6：本机扬声器出声开关（运行期实时生效，不重连、不重挂）。
            //   audiosink 1 = 正常往本机扬声器输出；audiosink 0 = 本机静音（仍收包、仍解码，只是不输出）。
            const bool on = line.find('1') != std::string::npos;
            sml::SetAudioSinkEnabled(on);
            std::printf("  ipc audiosink -> %d（%s）\n", on ? 1 : 0,
                        on ? "本机扬声器出声" : "本机扬声器静音：仍收包解码，不输出");
            std::fflush(stdout);
        } else if (line.rfind("gp ", 0) == 0) {
            // 0.6-B2：四个官方手柄开关 → 手柄线程（串流中改了立即生效）
            int mc = 1, sw = 0, bg = 0, gm = 1;
            if (std::sscanf(line.c_str(), "gp %d %d %d %d", &mc, &sw, &bg, &gm) == 4) {
                g_padMultiWant.store(mc != 0);
                g_padSwapWant.store(sw != 0);
                g_padBgWant.store(bg != 0);
                g_padMouseWant.store(gm != 0);
                ApplyGamepadWants();
                std::printf("  ipc gp -> multiController=%d swapFaceButtons=%d backgroundGamepad=%d gamepadMouse=%d\n",
                            mc ? 1 : 0, sw ? 1 : 0, bg ? 1 : 0, gm ? 1 : 0);
                std::fflush(stdout);
            }
        } else if (line.rfind("gpvirt ", 0) == 0) {
            // 0.6-B2：仅 SML_GP_TEST=1 的虚拟手柄取证通道（不是产品功能）；未开启时由模块拒绝并打印
            if (!sml::GamepadTestCommand(line) && line.rfind("gpvirt list", 0) == 0) {
                auto devs = sml::GamepadGetDevices();
                std::printf("GP list count=%zu\n", devs.size());
                std::fflush(stdout);
            }
        } else if (line.rfind("hover", 0) == 0) {
            const bool on = line.find('1') != std::string::npos;
            g_hover = on;
            std::printf("  ipc hover -> %s\n", on ? "在画面里（悬停接管）" : "离开画面");
            std::fflush(stdout);
        } else if (line.rfind("disp", 0) == 0) {
            // 0.3-07 修订：disp window|borderless|actual —— 只换呈现形态，不动会话
            const std::string v = line.substr(4);
            int m = 0;
            const char* name = "window";
            if (v.find("actual") != std::string::npos) { m = 2; name = "actual"; }
            else if (v.find("borderless") != std::string::npos) { m = 1; name = "borderless"; }
            g_dispWant.store(m);
            if (sml::InputPump* p = g_inputPump.load()) p->SetDispMode(m);
            std::printf("  ipc disp -> %s（只换呈现形态，会话不变）\n", name);
            std::fflush(stdout);
        } else if (line.rfind("hotkey ", 0) == 0) {
            // 0.6.3-A3：串流中改键即时生效（主进程 config:set 写一行）。
            //   格式：hotkey release <expr> / hotkey stop <expr>
            // 解析失败打 error、保持原键位、不影响串流；不许静默退回某个默认值。
            auto trim = [](const std::string& s) {
                size_t b = 0, e = s.size();
                while (b < e && std::isspace((unsigned char)s[b])) ++b;
                while (e > b && std::isspace((unsigned char)s[e - 1])) --e;
                return s.substr(b, e - b);
            };
            const bool isRel = (line == "hotkey release") || (line.rfind("hotkey release ", 0) == 0);
            const bool isStop = (line == "hotkey stop") || (line.rfind("hotkey stop ", 0) == 0);
            if (isRel) {
                const std::string expr = (line.size() >= 15) ? trim(line.substr(15)) : std::string();
                std::string err;
                if (sml::SetHotkeyRelease(expr, &err)) {
                    const sml::HotkeySlot s = sml::GetHotkeyRelease();
                    std::printf("  ipc hotkey release -> %s\n", s.text.c_str());
                } else {
                    const sml::HotkeySlot cur = sml::GetHotkeyRelease();
                    std::printf("  ipc hotkey release error: %s（保持原键位 %s）\n", err.c_str(), cur.text.c_str());
                }
                std::fflush(stdout);
            } else if (isStop) {
                const std::string expr = (line.size() >= 12) ? trim(line.substr(12)) : std::string();
                std::string err;
                if (sml::SetHotkeyStop(expr, &err)) {
                    const sml::HotkeySlot s = sml::GetHotkeyStop();
                    std::printf("  ipc hotkey stop -> %s\n", s.text.c_str());
                } else {
                    const sml::HotkeySlot cur = sml::GetHotkeyStop();
                    std::printf("  ipc hotkey stop error: %s（保持原键位 %s）\n", err.c_str(), cur.text.c_str());
                }
                std::fflush(stdout);
            } else {
                std::printf("  ipc hotkey error: 未知目标（只接受 release / stop）\n");
                std::fflush(stdout);
            }
        } else if (line.rfind("quit", 0) == 0) {
            std::printf("  ipc quit -> 收尾\n");
            std::fflush(stdout);
            g_ipcQuit = true;
            g_quit = true;
            return;
        }
    }
    g_ipcQuit = true;
    g_quit = true;
}


// Offline replay driver (--replay): walks a raw Annex-B file, cuts it into access units at every
// SPS NAL (x264's repeat-headers packing puts SPS/PPS/SEI/IDR together) and pushes them into the
// same queue the live path uses, paced at the negotiated frame rate.
// 0.3-17：dropEvery > 1 时每 N 个 AU 丢掉 1 个（只丢喂入、序号照走），用来复现「主机发了、
// 网络没到」的帧序号断档。这是回放调试口，不影响真机链路。
static void ReplayFile(const std::string& path, int fps, int dropEvery = 0) {
    FILE* f = std::fopen(path.c_str(), "rb");
    if (!f) {
        std::printf("  打不开 %s\n", path.c_str());
        return;
    }
    std::vector<unsigned char> buf;
    unsigned char tmp[65536];
    size_t n;
    while ((n = std::fread(tmp, 1, sizeof(tmp), f)) > 0) buf.insert(buf.end(), tmp, tmp + n);
    std::fclose(f);

    // Split into access units: an SPS/AUD that follows slice data opens the next AU. An AUD that
    // opens with the parameter sets (no slice yet) stays in the same AU, otherwise we would feed
    // the decoder a delimiter-only packet.
    std::vector<std::vector<unsigned char>> aus;
    std::vector<unsigned char> cur;
    bool hasVcl = false;
    size_t i = 0;
    while (i + 3 < buf.size()) {
        const bool sc3 = buf[i] == 0 && buf[i + 1] == 0 && buf[i + 2] == 1;
        const bool sc4 = i + 4 <= buf.size() && buf[i] == 0 && buf[i + 1] == 0 && buf[i + 2] == 0 &&
                         buf[i + 3] == 1;
        if (!sc3 && !sc4) {
            ++i;
            continue;
        }
        const int type = buf[i + (sc3 ? 3 : 4)] & 0x1F;
        if ((type == 7 || type == 9) && !cur.empty() && hasVcl) {
            aus.push_back(cur);
            cur.clear();
            hasVcl = false;
        }
        // find the end of this NAL (next start code)
        size_t j = i + (sc3 ? 3 : 4) + 1;
        while (j + 3 <= buf.size()) {
            if (buf[j] == 0 && buf[j + 1] == 0 &&
                (buf[j + 2] == 1 || (j + 4 <= buf.size() && buf[j + 2] == 0 && buf[j + 3] == 1))) {
                break;
            }
            ++j;
        }
        if (type == 1 || type == 5) hasVcl = true;
        cur.insert(cur.end(), buf.begin() + i, buf.begin() + j);
        i = j;
    }
    if (!cur.empty()) aus.push_back(cur);

    std::printf("  replay: %zu 个访问单元, %zu 字节, 按 %d fps 喂入\n", aus.size(), buf.size(), fps);
    if (dropEvery > 1) std::printf("  replay: 人为丢包，每 %d 个 AU 丢 1 个（序号照走）\n", dropEvery);
    std::fflush(stdout);

    const auto t0 = std::chrono::steady_clock::now();
    for (size_t k = 0; k < aus.size() && !g_quit; ++k) {
        // 0.3-17：回放的帧序号 = 文件里的 AU 顺序号；丢掉的那个 AU，序号照样占位。
        const long long frameNo = (long long)k;
        if (dropEvery > 1 && ((frameNo + 1) % dropEvery) == 0) {
            const auto due = t0 + std::chrono::microseconds((long long)(k + 1) * 1000000LL / fps);
            std::this_thread::sleep_until(due);
            continue;
        }
        bool key = false;
        {
            size_t p = 0;
            while (p + 3 < aus[k].size()) {
                const bool s3 = aus[k][p] == 0 && aus[k][p + 1] == 0 && aus[k][p + 2] == 1;
                const bool s4 = p + 4 <= aus[k].size() && aus[k][p] == 0 && aus[k][p + 1] == 0 &&
                                aus[k][p + 2] == 0 && aus[k][p + 3] == 1;
                if (s3 || s4) {
                    if (((aus[k][p + (s3 ? 3 : 4)]) & 0x1F) == 5) key = true;
                    p += s3 ? 3 : 4;
                } else {
                    ++p;
                }
            }
        }
        g_videoFrames++;
        g_videoBytes += (long long)aus[k].size();
        SubmitAu(aus[k], key, -1.0, frameNo);
        const auto due = t0 + std::chrono::microseconds((long long)(k + 1) * 1000000LL / fps);
        std::this_thread::sleep_until(due);
    }
    std::printf("  replay: 已喂完 %zu 个单元\n", aus.size());
    std::fflush(stdout);
}

/* 0.3-04：把 "d3d11va,software" 拆成候选表。空串按默认（硬解优先）。
   未知名字不在这里拦，交给尝试环节报 unknown_backend，日志上能看见到底试过什么。 */
static std::vector<std::string> SplitDecoderList(const std::string& s) {
    std::vector<std::string> out;
    std::string cur;
    for (size_t i = 0; i <= s.size(); ++i) {
        if (i == s.size() || s[i] == ',') {
            // trim
            size_t b = 0, e = cur.size();
            while (b < e && (cur[b] == ' ' || cur[b] == '\t')) ++b;
            while (e > b && (cur[e - 1] == ' ' || cur[e - 1] == '\t')) --e;
            if (e > b) out.push_back(cur.substr(b, e - b));
            cur.clear();
        } else {
            cur.push_back(s[i]);
        }
    }
    return out;
}

/* 测试钩子（只在设了环境变量时生效）：SML_DECODER_FAIL=d3d11va[,software] 让这些候选
   在尝试环节直接失败，用来验证「首选不可用 -> 回退下一个」。正常启动没有这个变量。 */
static bool DecoderFailInjected(const std::string& backend) {
    static bool loaded = false;
    static std::vector<std::string> list;
    if (!loaded) {
        loaded = true;
        const char* v = std::getenv("SML_DECODER_FAIL");
        if (v) list = SplitDecoderList(v);
    }
    for (const auto& x : list) {
        if (x == backend) return true;
    }
    return false;
}

/* 按候选顺序依次尝试，失败回退下一个；每个候选一行 try，成功再一行 selected。
   强制（force 非空）时候选表只有它一个：失败就明确 selected=none，绝不静默换别的。 */
static bool OpenDecoderChain(Gpu* gpu, int w, int h, AVCodecID cid, bool tenBit, Decoder* dec,
                             const std::string& list, const std::string& force,
                             std::string* err) {
    std::vector<std::string> cands = SplitDecoderList(force.empty() ? list : force);
    if (cands.empty()) cands.push_back("d3d11va");
    *err = "";
    for (size_t i = 0; i < cands.size(); ++i) {
        const std::string& be = cands[i];
        const std::string next = (i + 1 < cands.size()) ? cands[i + 1] : "none";
        std::string e;
        bool ok = false;
        if (be != "d3d11va" && be != "software") {
            e = "unknown_backend";
        } else if (DecoderFailInjected(be)) {
            e = "injected(SML_DECODER_FAIL)";
        } else {
            ok = dec->OpenStreamWith(gpu, w, h, cid, tenBit, be, &e);
        }
        std::printf("DECODER try=%s result=%s reason=%s -> next=%s\n", be.c_str(),
                    ok ? "ok" : "fail", ok ? "-" : e.c_str(), next.c_str());
        std::fflush(stdout);
        if (ok) {
            std::printf("DECODER selected=%s hw=%d\n", be.c_str(), dec->hardware() ? 1 : 0);
            std::fflush(stdout);
            g_decoderBackend = be;
            return true;
        }
        *err = e;
    }
    std::printf("DECODER selected=none forced=%s reason=%s\n",
                force.empty() ? "-" : force.c_str(), err->empty() ? "all_candidates_failed"
                                                                  : err->c_str());
    std::fflush(stdout);
    return false;
}

/* SPS 变化重开解码器：先沿用它，再按优先级表补上后面的候选。 */
static std::string DecoderListStartingWith(const std::string& list, const std::string& first) {
    if (first.empty()) return list;
    std::vector<std::string> cands = SplitDecoderList(list);
    std::string out = first;
    for (const auto& c : cands) {
        if (c == first) continue;
        out += "," + c;
    }
    return out;
}

// Decodes the queued access units and presents them through the shared overlay mount (T04
// Renderer + EmbedHost). Runs on the main thread so the message pump, decode and present are
// all on one thread. There is no standalone-window path any more, by design.
static bool VideoLoop(int width, int height, int runSeconds, HWND host, sml::EmbedHost* embed,
                      AVCodecID codecId = AV_CODEC_ID_H264, bool tenBit = false) {
    // Per-monitor DPI awareness: otherwise Windows scales our window and the client area
    // mismatch makes the presenter resize on every frame.
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    // T2：从这一刻开始算"初始化"，看门狗也从这一刻起计时。
    const double initT2 = (double)NowMs();
    /* 0.3-36：进 VideoLoop 时 T1 应该已经成功。没成功就显式打一行，不许默默写 T2 ——
       否则事后只看 dump 分不清「真连上了但没数据」和「压根没连上」。 */
    if (g_t1Ms.load() < 0 && g_session.load() != kSessEstablished) {
        if (g_replayMode.load()) {
            std::printf("[init] 提示：replay 路径进入 VideoLoop，未连主机（T1 不适用）\n");
        } else {
            std::printf("WARN VideoLoop entered without T1 established（会话状态=%s）\n",
                        SessionName(g_session.load()));
        }
        std::fflush(stdout);
    }
    g_t2Ms.store(initT2);
    g_readyMs.store(-1.0);
    g_initTimeout.store(false);
    g_initStage.store(kInitNone);
    std::printf("[init] T2 开始初始化（就绪口径 = 解码出第 1 帧，与是否可见无关；超时 %lld ms）\n",
                kInitTimeoutMs);
    std::fflush(stdout);
    InitWatchStart(initT2);

    // 调试注入（--init-stall）：连接/T1 已完成、T2 看门狗已开始计时，在真正初始化 overlay/
    // 解码器之前睡指定毫秒，制造「15 秒没有第 1 帧」。不放在连接/握手阶段，否则测的是别的路径。
    // 睡眠按 50ms 切片并检查 g_quit：看门狗超时置位后立刻退出，不会多睡到 kInitHardMs 兜底。
    if (g_initStallMs.load() > 0) {
        const long long stallMs = g_initStallMs.load();
        std::printf("[init] stall injected %lld ms\n", stallMs);
        std::fflush(stdout);
        const auto stallEnd = std::chrono::steady_clock::now() + std::chrono::milliseconds(stallMs);
        while (!g_quit.load() && std::chrono::steady_clock::now() < stallEnd) {
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
        }
        if (g_quit.load()) {
            // 看门狗已在 stall 期间触发超时：停掉看门狗，按主循环退出的同一口径写结果，
            // VideoLoop 会返回 false，StartStream 统一收尾并以 21 退出（0.1.3-07 起不再自动重试）。
            InitWatchStop();
            g_lastInitResult.store(g_initTimeout.load() ? 2 : 3);
            std::printf("[init] stall 期间被中断（阶段：%s，收到 %lld 帧 / 解码 %lld / 显示 %lld）\n",
                        InitStageName(g_initStage.load()), g_videoFrames.load(),
                        g_framesDecoded.load(), g_framesPresented.load());
            std::fflush(stdout);
            return false;
        }
    }

    const double tOverlay = InitBegin(kInitOverlay);
    HWND hwnd = sml::EmbedHost::CreateOverlay(host, L"SunMoonLinkPicture", PictureWndProc, 0, 0,
                                              width, height);
    if (!hwnd) {
        std::printf("  overlay 创建失败\n");
        std::fflush(stdout);
        InitWatchStop();
        g_lastInitResult.store(3);
        return false;
    }
    InitEnd(kInitOverlay, tOverlay);
    embed->Bind(host, hwnd, /*overlayMode=*/true);

    std::string err;
    Gpu gpu;
    Renderer renderer;
    Decoder dec;
    bool ok = false;
    do {
        const double tDev = InitBegin(kInitDevice);
        if (!gpu.Create(Gpu::MonitorForWindow(host), L"", &err)) {
            std::printf("  D3D11 设备创建失败: %s\n", err.c_str());
            break;
        }
        InitEnd(kInitDevice, tDev);

        // adapter 一步单独打：LUID / 名称 / VRAM，以及渲染器和解码器是不是同一块。
        const double tAd = InitBegin(kInitAdapter);
        {
            std::lock_guard<std::mutex> g(g_gpuInfoMu);
            g_gpuName = gpu.adapterName();
            g_gpuLuidHigh = (unsigned)gpu.luid().HighPart;
            g_gpuLuidLow = (unsigned)gpu.luid().LowPart;
            g_gpuVramMb = gpu.dedicatedVramMb();
            g_gpuVendor = gpu.vendorId();
        }
        std::printf("[init]   选中的 adapter: \"%s\" LUID=%08X:%08X VRAM=%u MB vendor=0x%04X "
                    "驱动这块屏=%s\n",
                    gpu.adapterName().c_str(), (unsigned)gpu.luid().HighPart,
                    (unsigned)gpu.luid().LowPart, gpu.dedicatedVramMb(), gpu.vendorId(),
                    Gpu::AdapterDrivesMonitor(gpu.factory(), gpu.luid(), Gpu::MonitorForWindow(host))
                        ? "是" : "否");
        std::printf("[init]   渲染器 / 解码器 adapter: 同一块（LUID=%08X:%08X）\n",
                    (unsigned)gpu.luid().HighPart, (unsigned)gpu.luid().LowPart);
        std::fflush(stdout);
        InitEnd(kInitAdapter, tAd);

        const double tRen = InitBegin(kInitRenderer);
        if (!renderer.Init(&gpu, hwnd, &err)) {
            std::printf("  渲染器初始化失败: %s\n", err.c_str());
            break;
        }
        InitEnd(kInitRenderer, tRen);

        const double tDec = InitBegin(kInitDecoder);
        if (!OpenDecoderChain(&gpu, width, height, codecId, tenBit, &dec, g_decoderPriority,
                              g_decoderForce, &err)) {
            std::printf("  解码器初始化失败: %s\n", err.c_str());
            break;
        }
        InitEnd(kInitDecoder, tDec);
        // 0.3-41 T0：分辨率一并落统计口径（解码链按协商尺寸开起来，后续 SPS 变化再跟随）。
        if (width > 0 && height > 0) {
            g_resW.store(width);
            g_resH.store(height);
        }
        ok = true;
    } while (false);

    if (!ok) {
        std::printf("[init] 初始化中断（阶段：%s）\n", InitStageName(g_initStage.load()));
        std::fflush(stdout);
        InitWatchStop();
        g_lastInitResult.store(3);
        dec.Close();
        renderer.Shutdown();
        gpu.Destroy();
        DestroyWindow(hwnd);
        return false;
    }
    g_initStage.store(kInitWaitFrame);
    std::printf("[init] +%7.3fs 初始化设备完成，等首帧（到这里为止 %.0f ms）\n",
                InitSinceT2() / 1000.0, InitSinceT2());
    std::fflush(stdout);

    std::printf("  画面输出就绪: %dx%d | 解码 %s | 渲染 %s | 挂载方式 overlay(child-of)\n", width,
                height, dec.codecName().c_str(), renderer.srvModeName().c_str());

    // T07 任务 1：绝对模式输入。位置走 GetCursorPos（物理像素），按键/滚轮走 Raw Input，
    // 全部在独立线程里，绝不和这里的解码/呈现共用循环。
    InputPump input;
    // 0.6-B1：主进程可能在输入线程创建前就把配置发到了 stdin，这里一并灌进去。
    input.SetMouseMode((sml::InputPump::MouseMode)g_mouseModeWant.load());
    input.SetSysKeysMode((sml::InputPump::SysKeysMode)g_sysKeysWant.load());
    input.SetDispMode(g_dispWant.load());
    input.SetChromeOver(g_chromeOverWant.load());
    if (g_menuGate.load()) input.SetMenuGate(true);   // 0.10 卡5：菜单闸意图在输入线程创建前就到达时补灌
    input.SetAppKind((sml::InputPump::AppKind)g_appKindWant.load());
    {
        // 对照实验开关：SML_NO_INPUT=1 时完全不启动输入线程，用来判断故障是否由输入线程引入。
        char noin[8] = {0};
        const bool skipInput = GetEnvironmentVariableA("SML_NO_INPUT", noin, sizeof(noin)) > 0 && noin[0] == '1';
        std::string ierr;
        if (skipInput) {
            std::printf("  输入线程已禁用（SML_NO_INPUT=1，对照实验）\n");
        } else if (input.Start(hwnd, host, &renderer, &g_connected, &ierr)) {
            g_inputPump.store(&input);   // 供 stdin 的 lock / unlock 使用（任务 5 接线也走这里）
            input.SetPaused(&g_paused);  // 画面暂停期间停发但不补松
            input.SetHover(&g_hover);    // 悬停接管：没有焦点也能动光标
            const sml::HotkeySlot relHkPrint = sml::GetHotkeyRelease();
            const sml::HotkeySlot stopHkPrint = sml::GetHotkeyStop();
            std::printf("  输入线程已启动: 鼠标三档 + 键盘 + 悬停接管（独立线程）\n"
                        "  热键: %s 释放鼠标 | %s 停流\n",
                        relHkPrint.text.c_str(), stopHkPrint.text.c_str());
        } else {
            std::printf("  输入线程启动失败: %s（画面照常，暂时不能操作主机）\n", ierr.c_str());
        }
    }
    {
        const sml::HotkeySlot relHkPrint = sml::GetHotkeyRelease();
        const sml::HotkeySlot stopHkPrint = sml::GetHotkeyStop();
        std::printf("  热键: %s = 释放鼠标 | %s = 停流 + 解锁\n",
                    relHkPrint.text.c_str(), stopHkPrint.text.c_str());
    }
    std::fflush(stdout);
    // 0.6-B2：手柄采集线程。音频已在前面 LiStartConnection 阶段初始化好（先把音频跑通再接管手柄）。
    ApplyGamepadWants();
    if (sml::GamepadStart(&g_paused, &g_watchOnly, &g_connected, &g_quit, &g_menuGate)) {
        std::printf("  手柄线程已启动: SDL_GameController 采集（独立线程，事件泵单线程独占）\n");
    } else {
        std::printf("  手柄线程启动失败（键鼠与画面不受影响）\n");
    }
    std::fflush(stdout);

    const auto t0 = std::chrono::steady_clock::now();
    long long lastFrames = 0;
    long long lastPres = 0;
    int lastSec = 0;
    int lastDecErrLog = 0;
    double presSum = 0.0;
    long long presCount = 0;
    int curW = width;
    int curH = height;

    while (!g_quit) {
        MSG msg;
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_QUIT) g_quit = true;
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if (g_quit) break;

        // 0.6.3-A3：热键从配置读：停流 = g_hotkeyStop（等价于原 Ctrl+Alt+Shift+Q），释放鼠标在输入线程轮询。
        // 0.6.2-D2：已撤掉 Esc 解锁——Esc 纯转发给被控端，本机不再因 Esc 解锁。
        // 画面窗口是穿透的、永远拿不到焦点，所以只能轮询键盘状态，这样不管谁在前台都有效。
        {
            static bool comboPrev = false;
            const sml::HotkeySlot stopHk = sml::GetHotkeyStop();
            const bool combo = stopHk.enabled && sml::MatchHotkey(stopHk.spec);
            // 0.6.4-E：热键判定来源互斥——钩子在时只认钩子路径在物理按下沿置的 pending（含未捕获时钩子照常
            // 跟踪，捕获生效时主键被吞也能触发）；钩子不在才退回 AsyncKeyDown 轮询。
            sml::InputPump* ip = g_inputPump.load();
            const bool hasHook = ip && ip->HookInstalled();
            bool hookPressed = false;
            if (ip) hookPressed = hasHook ? (ip->ConsumeHotkeyStopPending() && ip->HotkeyOwner()) : false;
            // 0.11-C 卡4：停流热键只归可见会话（隐藏会话的 overlay 不可见，不响应停流键，两路并行时互不影响）。
            // 0.11-I 卡10：多宿主窗口（主窗 + 独立窗）各自可见时按前台归属，只停当前聚焦那一路。
            const bool pollPressed = !hasHook && combo && !comboPrev && ip && ip->HotkeyOwner();
            if (stopHk.enabled && (pollPressed || hookPressed)) {
                // 先发结构化事件（独立前缀，主进程按整行匹配识别用户停流），再走原有退出流程。
                std::printf("EVT user-stop\n");
                std::fflush(stdout);
                std::printf("  收到 %s -> 停流并解锁\n", stopHk.text.c_str());
                std::fflush(stdout);
                g_quit = true;
                break;
            }
            comboPrev = combo;
        }

        // 收帧超时心跳：每 500ms 看一眼。
        //   2 秒没帧 -> 暂停（停发输入，绝不补松：抖几秒就松掉用户按着的 W，人物停下比卡一下更糟）
        //   接着好起来 -> 恢复（接着说，按键状态原样保留）
        //   连续 15 秒没帧 -> 终止（补松 + 提示重新连接；V0.1 不重连）
        {
            static auto hbNext = std::chrono::steady_clock::now();
            static bool paused = false;
            static bool declared = false;
            static long long gapMax = 0;
            const auto hbNow = std::chrono::steady_clock::now();
            if (!declared && hbNow >= hbNext) {
                hbNext = hbNow + std::chrono::milliseconds(500);
                const long long last = g_lastFrameMs.load();
                // 至少收到 30 帧才启用判断：握手后头几秒是"先给一张、等 IDR"的稀疏期，
                // 实测开局 5 秒只有 12 帧（2.4 fps），那时候判 2 秒没帧就是误报。
                if (last >= 0 && g_videoFrames.load() >= 30) {
                    const long long gap = NowMs() - last;
                    if (gap > gapMax) gapMax = gap;
                    if (!paused && gap >= kStallMs) {
                        paused = true;
                        g_paused = true;   // 输入泵直接看这个：不发、不补松
                        std::printf("\n画面暂停：连续 %.1f 秒没有收到画面（输入已暂停，按住的键不动）\n",
                                    (double)gap / 1000.0);
                        std::fflush(stdout);
                    } else if (paused && gap >= kTerminateMs) {
                        declared = true;
                        std::printf("\n连接中断：连续 %.1f 秒没有收到画面（已松开全部按键，请重新连接）\n",
                                    (double)gap / 1000.0);
                        std::fflush(stdout);
                        g_connected = false;   // 输入泵的 Active() 直接看这个：立刻停发
                        g_paused = false;
                        if (sml::InputPump* p = g_inputPump.load()) p->RequestReleaseAll(true);
                    } else if (paused && gap < kStallMs) {
                        paused = false;
                        g_paused = false;
                        std::printf("\n画面恢复：停顿 %.1f 秒后重新收到画面，继续发送\n",
                                    (double)gapMax / 1000.0);
                        std::fflush(stdout);
                        gapMax = 0;
                    }
                }
            }
        }

        // 0.3-06l L1：会话断开判定（唯一一处，音频视频都看）。
        //   判据：音频无包 且 视频无帧，同一时刻都超过 3 秒 —— 只缺一样不判
        //   （音频链路单独坏、或画面静止但音频还在走，都不算会话断开）。
        //   判了就把主循环收掉，由 Electron 走自动重连；这里不自己重建连接，只负责"说清断了"。
        {
            static auto l1Next = std::chrono::steady_clock::now();
            static bool l1Declared = false;
            const auto l1Now = std::chrono::steady_clock::now();
            if (!l1Declared && l1Now >= l1Next) {
                l1Next = l1Now + std::chrono::milliseconds(200);
                const long long aLast = sml::AudioLastPacketMs();
                const long long vLast = g_lastFrameMs.load();
                // 两边都得有过数据才判，否则会把"还没开始播"当成断线。
                // 注意不能加 g_connected 条件：控制流先断时它已经被置 false，
                // 而"控制流断了、画面和声音也没了"恰恰就是要判的那种情况。
                if (aLast > 0 && vLast > 0) {
                    const long long aGap = NowMs() - aLast;
                    const long long vGap = NowMs() - vLast;
                    if (aGap >= kSessLostMs && vGap >= kSessLostMs) {
                        l1Declared = true;
                        g_sessLost.store(true);
                        std::printf("\nSMLSESSION lost=1 agap=%lld vgap=%lld (audio/video 双停 %lld ms)\n",
                                    aGap, vGap, kSessLostMs);
                        std::printf("会话断开：音频 %.1f 秒无包、画面 %.1f 秒无帧 -> 交上层自动重连\n",
                                    (double)aGap / 1000.0, (double)vGap / 1000.0);
                        std::fflush(stdout);
                        g_connected = false;
                        g_paused = false;
                        if (sml::InputPump* p = g_inputPump.load()) p->RequestReleaseAll(true);
                        g_quit = true;
                    }
                }
            }
        }

        // 0.2-19 §2 recv 埋点 + §3.3 恢复分级 / IDR 重试：主循环内 200ms tick（steady_clock 轮询，
        // 与上面 500ms 心跳同一模式，不新增 setInterval/CreateTimer 之类的周期定时器）。
        {
            static auto recvNext = std::chrono::steady_clock::now();
            static long long lastRecvFrames = 0;
            static long long lastRecvBytes = 0;
            static long long idrStartMs = -1;   // 本次严重卡顿 IDR 重试起点；-1=空闲
            static int idrSent = 0;
            static long long idrLastSendMs = 0;
            static bool lightAnnounced = false;
            const auto recvNow = std::chrono::steady_clock::now();
            if (recvNow >= recvNext && g_videoFrames.load() >= 30) {
                recvNext = recvNow + std::chrono::milliseconds(200);
                const long long nowMs = NowMs();
                const long long last = g_lastFrameMs.load();
                const long long ago = last >= 0 ? nowMs - last : -1;
                const long long frames = g_videoFrames.load();
                const long long bytes = g_videoBytes.load();
                const long long df = frames - lastRecvFrames;
                const long long db = bytes - lastRecvBytes;
                lastRecvFrames = frames;
                lastRecvBytes = bytes;
                const double fps = df * 1000.0 / 200.0;
                // §2 判 A/B：lastPktAgo 大且 bytes≈0 = 没包到（隧道断，A）；
                // lastPktAgo 小但画面不流动 = 包到了没处理（客户端收包饿死，B）。
                std::printf("recv: lastPktAgo=%lldms bytes=%lld q=%d fps=%.1f\n",
                            ago, db, g_qDepth.load(), fps);
                std::fflush(stdout);

                const long long gap = ago;  // 距最后一个解码单元
                // 收到新 IDR：立刻结束重试（卡 §3.3：收到 IDR 立刻停）。
                if (idrStartMs >= 0) {
                    const long long idrAt = g_lastIdrMs.load();
                    if (idrAt > idrStartMs) {
                        g_idrRetryOk.fetch_add(1);
                        std::printf("[恢复] 收到 IDR，停止重试（共 %d 次，耗时 %lld ms）\n",
                                    idrSent, nowMs - idrStartMs);
                        std::fflush(stdout);
                        idrStartMs = -1;
                        idrSent = 0;
                        idrLastSendMs = 0;
                    }
                }
                if (gap >= 2000) {
                    // >2s 严重：强制 IDR，200ms 间隔最多 10 次（§3.3）。码率重协商由 0.2-04
                    // 自动重连（重挂同参数）承接；本版不引入自适应码率（卡 §6）。
                    if (idrStartMs < 0) {
                        idrStartMs = nowMs;
                        idrSent = 0;
                        idrLastSendMs = 0;
                        std::printf("[恢复] 严重卡顿 %.1f 秒（>2s）：开始 IDR 重试（200ms×10）\n",
                                    (double)gap / 1000.0);
                        std::fflush(stdout);
                    }
                    if (idrSent < 10 && nowMs - idrLastSendMs >= 200) {
                        LiRequestIdrFrame();
                        idrSent++;
                        idrLastSendMs = nowMs;
                        g_idrRetrySent.fetch_add(1);
                        std::printf("[恢复] IDR 请求 #%d/10（t=%llds）\n", idrSent, nowMs / 1000);
                        std::fflush(stdout);
                    }
                } else if (gap >= 400) {
                    // >400ms 轻微：只做抖动缓冲补偿（§4 缓冲落地后在此生效），不刷 IDR。
                    if (!lightAnnounced) {
                        lightAnnounced = true;
                        std::printf("[恢复] 轻微卡顿 %.1f 秒（>400ms）：抖动缓冲补偿（§4）\n",
                                    (double)gap / 1000.0);
                        std::fflush(stdout);
                    }
                } else {
                    lightAnnounced = false;
                    if (idrStartMs >= 0) {
                        // 帧已恢复但没等到新 IDR（主机可能直接续上）：结束本轮重试。
                        std::printf("[恢复] 画面恢复，结束 IDR 重试（共 %d 次，未等到新 IDR）\n", idrSent);
                        std::fflush(stdout);
                        idrStartMs = -1;
                        idrSent = 0;
                        idrLastSendMs = 0;
                    }
                }
            }
        }

        // Glue the picture onto the host's slot (drag / resize / DPI / minimize all show up here).
        sml::EmbedHost::Placement place;
        const sml::EmbedHost::State st = embed->Sync(&place);
        if (st == sml::EmbedHost::State::HostGone) {
            std::printf("  宿主窗口已关闭 -> 收尾\n");
            std::fflush(stdout);
            g_quit = true;
            break;
        }
        const bool hostHidden =
            (st == sml::EmbedHost::State::Hidden) || embed->HiddenByRect();

        /* 0.3-07 修订 屏幕模式：只动「呈现形态」——窗口铺多大、缩放是不是 1:1。
           窗口形态归主进程（铺满整屏），这里只切 1:1 缩放；交换链始终是同一个 flip-discard，
           解码器、解码队列、网络会话、码率与分辨率参数一概不碰，所以切模式不会断流、不会重挂。 */
        {
            static int appliedDisp = -1;
            const int wantDisp = g_dispWant.load();
            if (wantDisp != appliedDisp) {
                appliedDisp = wantDisp;
                renderer.SetScaleActual(wantDisp == 2);
                static const char* kDispName[] = {"窗口", "无边框全屏", "实际大小"};
                const int idx = (wantDisp >= 0 && wantDisp <= 2) ? wantDisp : 0;
                std::printf("  disp applied=%s（会话不变：ses 不重建、参数不动）\n", kDispName[idx]);
                std::fflush(stdout);
            }
        }
        bool clientSkipped = false;
        if (!hostHidden) {
            std::string serr;
            if (!renderer.SyncToClientArea(&clientSkipped, &serr)) {
                std::this_thread::sleep_for(std::chrono::milliseconds(5));
            }
        }
        /* 0.3-24：可见性每帧先定下来，就绪日志和统计行读的就是这一帧的真实状态。
           只作观测，不参与就绪判据（就绪只看解码）。 */
        g_visible.store((hostHidden || clientSkipped) ? 0 : 1);

        VideoUnit u;
        bool have = false;
        {
            std::lock_guard<std::mutex> g(g_vmu);
            if (!g_vq.empty()) {
                u = std::move(g_vq.front());
                g_vq.pop_front();
                have = true;
            }
            g_qDepth.store((int)g_vq.size());
        }
        if (!have) {
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        } else {
            // 0.3-16：queue = 出队时刻 - 入队时刻，即「收到 AU → 真正送进解码器」的等待。
            // 只记我方队列积压，不是发送侧；样本进 10s 窗口，不逐帧打日志。
            VstatAddQueue(((double)NowUs() - u.enqUs) / 1000.0);
            std::string ferr;
            // Always hand the decoder the parameter sets: the host may send them only once, in a
            // unit of their own, while the frame that needs them follows separately.
            std::vector<unsigned char> feed;
            bool paramsPending = false;
            size_t spsBytes = 0, ppsBytes = 0;
            {
                std::lock_guard<std::mutex> g(g_vmu);
                // A parameter set that arrived in a unit we could not queue (no IDR yet) still
                // needs a rebuild, otherwise the decoder keeps the old SPS and the picture smears.
                paramsPending = g_paramsPending;
                g_paramsPending = false;
                spsBytes = g_sps.size();
                ppsBytes = g_pps.size();
                feed.reserve(spsBytes + ppsBytes + u.data.size());
                feed.insert(feed.end(), g_sps.begin(), g_sps.end());
                feed.insert(feed.end(), g_pps.begin(), g_pps.end());
            }
            feed.insert(feed.end(), u.data.begin(), u.data.end());
            if (u.paramsChanged || paramsPending) {
                // 只有语义真的变了才走到这里（0.3-12）：SubmitAu 先按六项 SPS 字段比，字节变了语义
                // 没变的已经记成「跳过重建」并继续喂旧解码器。这里是 profile/分辨率/位深真的换了，
                // 旧解码器会拿着旧参数集把画面抹花，必须重开。
                //
                // The size has to be right *before* the switch-point IDR is fed: decoding that IDR
                // into a wrong-size pool means throwing it away, and then the whole GOP after the
                // switch has no reference frame (that is the visible smear). So probe the size of
                // the AU we are about to feed with a throwaway software decoder.
                // 这一次整 AU 软解（约 5–7 ms）只在真重建时付；跳过路径不再调用它，稳态每帧省一次。
                int nw = 0, nh = 0;
                const double tProbe = NowMs();
                const bool sized = Decoder::ProbeAuSize(feed.data(), (int)feed.size(), &nw, &nh);
                const double probeMs = NowMs() - tProbe;
                {
                    std::lock_guard<std::mutex> pg(g_vmu);
                    g_probeCount++;
                    g_probeSumMs += probeMs;
                    if (probeMs > g_probeMaxMs) g_probeMaxMs = probeMs;
                }
                std::printf("  [探测] 整 AU 软解 %zu 字节 -> %dx%d，耗时 %.2f ms\n", feed.size(), nw,
                            nh, probeMs);
                std::fflush(stdout);
                if (sized && nw > 0 && nh > 0 && (nw != curW || nh != curH)) {
                    std::printf("  [重建] 第 %lld 次：流内 SPS/PPS 变化，分辨率跟随 %dx%d -> %dx%d"
                                "（SPS %zu B / PPS %zu B）\n",
                                g_paramsRebuilds.load() + 1, curW, curH, nw, nh, spsBytes, ppsBytes);
                    curW = nw;
                    curH = nh;
                    g_resW.store(nw);
                    g_resH.store(nh);
                } else {
                    std::printf("  [重建] 第 %lld 次：流内 SPS/PPS 变化，按当前 %dx%d 重开解码器"
                                "（SPS %zu B / PPS %zu B）\n",
                                g_paramsRebuilds.load() + 1, curW, curH, spsBytes, ppsBytes);
                }
                std::fflush(stdout);
                dec.Close();
                std::string rerr;
                if (!OpenDecoderChain(&gpu, curW, curH, codecId, tenBit, &dec,
                                      DecoderListStartingWith(g_decoderPriority, g_decoderBackend),
                                      g_decoderForce, &rerr)) {
                    std::printf("  重建解码器失败: %s\n", rerr.c_str());
                    break;
                }
                g_paramsRebuilds++;
            }
            // 0.3-16：decode = 送进解码器 -> 第一帧出帧。计时从这里起（重建/探测不算解码本身）。
            const long long tDecUs = NowUs();
            if (!dec.FeedPacket(feed.data(), (int)feed.size(), u.key, &ferr)) {
                g_decodeErrs++;
                // A rejected access unit means the decoder state is out of sync: ask for a new IDR
                // rather than feeding the broken chain forever.
                {
                    std::lock_guard<std::mutex> g(g_vmu);
                    g_sawIdr = false;
                }
                if (lastDecErrLog < 3) {
                    std::printf("  送包失败: %s\n", ferr.c_str());
                    std::fflush(stdout);
                    ++lastDecErrLog;
                }
            }
            // Drain everything this AU produced; keep only the newest (a stall must not queue up).
            AVFrame* keep = nullptr;
            double dms = 0.0;
            double decSampleMs = -1.0;
            while (AVFrame* f = dec.PullFrame(&ferr, &dms)) {
                if (decSampleMs < 0.0) {
                    // 0.3-16：只取这一 AU 的第一帧出帧时刻，后续补帧不重复计入「一次解码调用」。
                    decSampleMs = ((double)NowUs() - (double)tDecUs) / 1000.0;
                }
                if (keep) Decoder::ReleaseFrame(keep);
                keep = f;
                g_framesDecoded++;
                /* 0.3-24 T2.1：就绪判据 = 解码出第 1 帧。这里只看解码，不看这一帧有没有显示到屏幕上。
                   窗口最小化 / occluded 时 present 会被跳掉，旧口径（等「已显示」）就永远不成立，
                   于是条条命撞 15 秒超时、以 21 退出。就绪与可见性解耦后，最小化起流也能正常回来。 */
                if (g_framesDecoded.load() == 1 && g_readyMs.load() < 0) {
                    const double rd = (double)NowMs();
                    g_readyMs.store(rd);
                    g_initStage.store(kInitReady);
                    InitWatchStop();
                    const long long ms = (long long)(rd - g_t2Ms.load());
                    g_lastInitMs.store(ms);
                    g_lastInitResult.store(1);
                    std::printf("[init] 就绪：第 1 帧已解码，T2 起 %lld ms"
                                "（收到 %lld / 解码 %lld / 显示 %lld / visible=%d）\n",
                                ms, g_videoFrames.load(), g_framesDecoded.load(),
                                g_framesPresented.load(), g_visible.load());
                    std::fflush(stdout);
                    // 0.3-06l V6b V2：就绪这一刻的首声证据（首包 / 首声分开写，没到就留 -1）
                    PrintAudioEvidence("ready");
                    if (g_stressMode && ms > 2000) {
                        char name[128];
                        std::snprintf(name, sizeof(name), "init-slow-%lldms-%lu.txt", ms,
                                      (unsigned long)GetCurrentProcessId());
                        if (FILE* f = std::fopen(name, "w")) {
                            DumpInitContext("slow_init_over_2000ms", f);
                            std::fclose(f);
                            std::printf("[init] 初始化超过 2 秒，现场已写到 %s\n", name);
                            std::fflush(stdout);
                        }
                    }
                }
            }
            if (decSampleMs >= 0.0) VstatAddDec(decSampleMs);
            if (!ferr.empty()) {
                g_decodeErrs++;
                {
                    std::lock_guard<std::mutex> g(g_vmu);
                    g_sawIdr = false;  // same reasoning as above: resync on a key frame
                }
                if (lastDecErrLog < 3) {
                    std::printf("  解码错误: %s\n", ferr.c_str());
                    std::fflush(stdout);
                    ++lastDecErrLog;
                }
            }

            // Safety net for a parameter-set change we did not see coming: adopt the frame's own
            // size, present it (nothing is thrown away), then rebuild before the next unit and ask
            // the host for a fresh IDR so the new decoder has a reference frame to start from.
            bool sizeFollowNext = false;
            if (keep && (keep->width != curW || keep->height != curH)) {
                curW = keep->width;
                curH = keep->height;
                g_resW.store(curW);
                g_resH.store(curH);
                sizeFollowNext = true;
            }

            if (keep) {
                ID3D11Texture2D* tex = (ID3D11Texture2D*)keep->data[0];
                const int slice = (int)(intptr_t)keep->data[1];
                std::string rerr;
                if (tex) {
                    if (hostHidden || clientSkipped) {
                        /* 0.3-24 T2.2：窗口最小化 / 客户区为 0 —— 不显示，但这不是错误。
                           这一帧照常解码、照常计入解码统计，只把 visible 记成 0；
                           队列、VSTAT、心跳全部继续，还原窗口后下一帧立刻可见（丢帧数为 0）。 */
                        g_framesNotShown++;
                    } else {
                    const ColorParams cp =
                        ColorParams::FromFrame(keep->colorspace, keep->color_range, keep->height);
                    renderer.WaitForFrameSlot(15);
                    const double tPres = NowMs();
                    if (renderer.Render(tex, slice, keep->width, keep->height, cp, &rerr)) {
                        const HRESULT hr = renderer.Present();
                        if (hr == S_OK) {
                            g_framesPresented++;
                            presSum += NowMs() - tPres;
                            presCount++;
                            // 画面重复检测（SML_HASH_FRAMES=1 时开）：拿缩放前的解码画面做 8x8 分块
                            // 平均亮度，和上一帧比。主机把一个采集画面重新编码再发一次时，像素没变、
                            // 包字节变了，所以只有"容差比对画面"能判出来；请求帧率高于采集刷新率时
                            // 这个占比会稳定在 50% 附近，这才是"假 120"的硬证据。
                            if (g_hashFrames) {
                                uint8_t grid[64];
                                if (renderer.SampleConv(grid)) {
                                    static uint8_t prevGrid[64] = {0};
                                    static bool hasPrevGrid = false;
                                    if (hasPrevGrid) {
                                        g_picPairs++;
                                        int worst = 0;
                                        for (int i = 0; i < 64; ++i) {
                                            const int d = std::abs((int)grid[i] - (int)prevGrid[i]);
                                            if (d > worst) worst = d;
                                        }
                                        if (worst <= 3) g_picRepeats++;   // 同一张画面，只是重新量化
                                    }
                                    std::memcpy(prevGrid, grid, sizeof(grid));
                                    hasPrevGrid = true;
                                }
                            }
                            // 临时取证（T06 任务 2）：SML_DUMP_CONV=目录 时把缩放前的转换帧存成 BMP，
                            // 用来区分「主机送来的帧本身比例就不对」和「客户端画幅映射不对」。
                            if (const char* dc = std::getenv("SML_DUMP_CONV")) {
                                static int convDumped = 0;
                                if (convDumped < 3) {
                                    char p2[MAX_PATH];
                                    std::snprintf(p2, sizeof(p2), "%s\\conv_%d.bmp", dc, convDumped);
                                    std::string derr2;
                                    renderer.DumpConvBmp(p2, &derr2);
                                    ++convDumped;
                                }
                            }
                            // Debug aid for the SPS-change test: read back what actually went to
                            // the screen, every 60 presented frames (no IO in the normal path).
                            const long long presented = g_framesPresented.load();
                            if (!g_dumpBackDir.empty() &&
                                (presented <= 2 || (presented >= 118 && presented <= 128) ||
                                 (presented >= 238 && presented <= 248) || presented == 359)) {
                                char p[MAX_PATH];
                                std::snprintf(p, sizeof(p), "%s\\back_%03lld.bmp", g_dumpBackDir.c_str(),
                                              presented);
                                std::string derr;
                                renderer.DumpBackBmp(p, &derr);
                            }
                        } else if (hr == DXGI_STATUS_OCCLUDED) {
                            /* 0.3-24 T2.2：DXGI 说「画面被遮住/不可见」，这是正常语义不是失败。
                               present 没成功就如实计入 occluded，visible=0，流照跑；
                               等它重新可见时下一帧自然回到 S_OK，计数不会卡死。 */
                            g_visible.store(0);
                            g_framesOccluded++;
                        } else if (lastDecErrLog < 3) {
                            std::printf("  显示失败: hr=0x%08X\n", (unsigned)hr);
                            std::fflush(stdout);
                            ++lastDecErrLog;
                        }
                    } else if (lastDecErrLog < 3) {
                        std::printf("  渲染失败: %s\n", rerr.c_str());
                        std::fflush(stdout);
                        ++lastDecErrLog;
                    }
                    }
                }
                Decoder::ReleaseFrame(keep);
            }

            if (sizeFollowNext) {
                std::printf("  [重建] 帧尺寸变化 -> %dx%d（第 %lld 次，下一单元生效，并请求新 IDR）\n",
                            curW, curH, g_paramsRebuilds.load() + 1);
                std::fflush(stdout);
                dec.Close();
                std::string rerr;
                if (!OpenDecoderChain(&gpu, curW, curH, codecId, tenBit, &dec,
                                      DecoderListStartingWith(g_decoderPriority, g_decoderBackend),
                                      g_decoderForce, &rerr)) {
                    std::printf("  重建解码器失败: %s\n", rerr.c_str());
                    break;
                }
                g_paramsRebuilds++;
                {
                    std::lock_guard<std::mutex> g(g_vmu);
                    g_sawIdr = false;
                }
            }
        }

        const auto elapsed = std::chrono::duration_cast<std::chrono::seconds>(
                                 std::chrono::steady_clock::now() - t0).count();
        if (elapsed >= lastSec + 5) {
            const long long f = g_videoFrames.load();
            // 0.3-41 T0：主统计行已统一到 VSTAT（10s 窗口，字段含 收到/解码/显示/队列峰值/帧率/分辨率）。
            // 这里只留下每 5 秒的重复帧诊断，不再单独打第二版统计行。
            {
                const long long tot = g_pairTotal.load();
                const long long same = g_pairSameSize.load();
                const long long sameBytes = g_pairSameBytes.load();
                std::printf("       重复帧: 同字节数 %lld/%lld = %.1f%% ，完全同内容 %.1f%%\n",
                            same, tot, tot > 0 ? 100.0 * (double)same / (double)tot : 0.0,
                            tot > 0 ? 100.0 * (double)sameBytes / (double)tot : 0.0);
                const long long pairs = g_picPairs.load();
                if (pairs > 0) {
                    std::printf("       画面重复: %lld/%lld = %.1f%%（同一张解码图送了两遍）\n",
                                g_picRepeats.load(), pairs,
                                100.0 * (double)g_picRepeats.load() / (double)pairs);
                }
            }
            std::fflush(stdout);
            input.LogStats();
            g_qPeak.store(g_qDepth.load());  // peak resets to the level we start the next window at
            lastFrames = f;
            lastPres = g_framesPresented.load();
            presSum = 0.0;
            presCount = 0;
            lastSec = (int)elapsed;
        }
        if (runSeconds > 0 && elapsed >= runSeconds) break;
    }
    (void)lastPres;

    // 0.6.2-D2：stdin 上 unlock 与 quit 前后脚到达；先让 input 线程把待处理的解锁请求（flush 段 why==0）
    // 跑完再 Stop()，否则 Stop() 兜底会抢先放掉裁剪，日志里看不到「解锁请求」，也跳过了 ExitLock 路径。
    input.DrainPendingUnlock(200);
    // 先停输入与手柄，再拆渲染：输入线程每 tick 都会读渲染器发布的画幅映射。
    sml::GamepadStop();
    input.Stop();
    g_inputPump.store(nullptr);
    InitWatchStop();
    const bool wasReady = g_readyMs.load() >= 0;
    if (!wasReady) {
        g_lastInitResult.store(g_initTimeout.load() ? 2 : 3);
        std::printf("[init] 本次没到就绪就结束了（阶段：%s，收到 %lld 帧 / 解码 %lld / 显示 %lld / visible=%d）\n",
                    InitStageName(g_initStage.load()), g_videoFrames.load(),
                    g_framesDecoded.load(), g_framesPresented.load(), g_visible.load());
        std::fflush(stdout);
    }
    // 0.3-06l V6b V2：退出这一刻再打一次首声证据（和就绪那次同一个格式，便于对照）
    PrintAudioEvidence("exit");
    dec.Close();
    {
        std::lock_guard<std::mutex> g(g_vmu);
        g_vq.clear();
    }
    renderer.Shutdown();
    gpu.Destroy();
    DestroyWindow(hwnd);
    return wasReady;
}

// 0.3-06 音频通路第一刀：真渲染器在 sml_audio.cpp（共享模式 WASAPI + FFmpeg Opus 解码，
// 5 ms 一包、丢包走 PLC）。这里只做回调转发：不自己起线程、不在收包线程里解码、
// 不在默认路径打高频日志（ASTAT 在音频模块里 10 s 一行）。
// ArInit 返非 0 会让库在 STAGE_AUDIO_STREAM_START 干净失败（整路断开，不静默无声）。
static int ArInit(int audioConfiguration, const POPUS_MULTISTREAM_CONFIGURATION opusConfig,
                  void* /*ctx*/, int /*flags*/) {
    return sml::AudioInit(audioConfiguration, opusConfig);
}
static void ArStart(void) { sml::AudioStart(); }
static void ArStop(void) { sml::AudioStop(); }
static void ArCleanup(void) { sml::AudioCleanup(); }
static void ArSample(char* data, int len) { sml::AudioPush(data, len); }

// ------------------------------------------------------------------ server API

struct ServerInfo {
    std::string xml;
    /* 0.5-B6：TLS 那份 /serverinfo 原文（空 = 没取到 / 没证书）。FsDisplayModes 只在这一份里。 */
    std::string xmlPaired;
    std::string appVersion;
    std::string gfeVersion;
    std::string hostName;
    int codecModes = 0;
    bool paired = false;
    int httpsPort = 47984;
};

// 0.3-06l V6b-3 A1b：明文首请求的单次预算（connect + send + recv 合计）。
// 定值依据：主机正常、服务已就绪时实测 10 次 /serverinfo 全部 30–41 ms；
// 但服务刚起的交接窗口里首个 SYN 会丢，Windows 的 SYN 重传阶梯是 1/3/7 s。
// 实测（V3 第 4 轮）预算 2000 ms 时连续 4 次都掐在重传点之前，一直等不到 SYN-ACK，
// 第 5 次才 29 ms 秒通，点击→首帧退到 13.7 s。改成 3000 才能盖住第 1 次重传（3 s）。
// 只有串流入口这一处用 5 次 × 1000 ms 退避覆盖住主机启动后 10 s 级的不应期，
// 其它调用点（配对 / 复核 / release）仍是 attempt=1 的老行为，不受这个预算影响。
static const int kServerInfoBudgetMs = 3000;
// 两次失败之间的内部退避。不复用 WaitRetryOrExit()：那条是给人按 R 的交互分支，
// Electron 拉起时 stdin 不是 TTY，走进去只会白等。
static const int kServerInfoRetryGapMs = 1000;

// 只重试「等一等可能就好」的失败：
//   连接超时 / 连接被重置 / 主机不可达 / 网络不可达 / 收包超时 / 空响应 / 503 / starting / SERVER_BUSY。
// 不重试：WSAECONNREFUSED（端口没开）、证书/TLS 握手错、401/403/404、非法参数 ——
// 这几种再等 6 秒也不会有别的结果，只会把用户晾在那儿。
static bool IsTransientServerInfoFailure(const HttpResponse& r) {
    if (!r.err.empty()) {
        switch (r.stage) {
            case kHttpStageConnect:
                return r.sockErr == WSAETIMEDOUT || r.sockErr == WSAEHOSTUNREACH ||
                       r.sockErr == WSAENETUNREACH || r.sockErr == WSAENETDOWN ||
                       r.sockErr == WSAECONNRESET || r.sockErr == WSAECONNABORTED ||
                       r.sockErr == WSAEWOULDBLOCK;
            case kHttpStageRecv:
                return r.timedOut || r.sockErr == WSAETIMEDOUT || r.sockErr == WSAECONNRESET ||
                       r.sockErr == WSAECONNABORTED || r.sockErr == 0;  // 0 = 一个字节没给就被关掉
            case kHttpStageSend:
                return r.sockErr == WSAETIMEDOUT || r.sockErr == WSAECONNRESET ||
                       r.sockErr == WSAECONNABORTED;
            default:
                return false;   // 解析错 / 地址非法：不是瞬时类
        }
    }
    if (r.status == 503) return true;   // 主机正在起 / 正忙：过几秒再问一次有意义
    if (r.status == 401 || r.status == 403 || r.status == 404) return false;
    // 200 不会走到这里（拿到 200 就已经有 appversion 了，循环直接 break），所以
    // SERVER_BUSY / starting 只在它们以非 200 形态出现时才作为重试依据。
    std::string low = r.body;
    for (auto& c : low) c = static_cast<char>(::tolower(static_cast<unsigned char>(c)));
    if (low.find("server_busy") != std::string::npos) return true;
    if (low.find("starting") != std::string::npos) return true;
    return false;
}

static ServerInfo FetchServerInfo(const std::string& host, const std::string& uid,
                                  const std::string& certPem, const std::string& keyPem,
                                  int plainAttempts = 1) {
    ServerInfo si;
    const std::string query = "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16);

    // Plain HTTP first: it answers while unpaired and tells us the real HTTPS port.
    // 0.3-06l V6b-3 A2：只有串流入口传 plainAttempts=5（首发 + 4 次重发，每次失败等 1000 ms，
    // 主机启动后那 10 s 级的不应期靠这条退避覆盖）。配对 / 复核 / release 仍按 1 次走，语义没变。
    const int attempts = plainAttempts < 1 ? 1 : plainAttempts;
    HttpResponse r;
    for (int attempt = 1; attempt <= attempts; ++attempt) {
        const auto a0 = std::chrono::steady_clock::now();
        r = HttpGetPlain(host, 47989, query, kServerInfoBudgetMs);
        const int elapsedMs = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(
                                                   std::chrono::steady_clock::now() - a0).count());
        if (attempts > 1) {
            // A3 打点：字段固定 attempt / elapsed_ms / ok / err，steady_clock 计时。
            std::printf("[SMLServerInfo] attempt=%d/%d elapsed_ms=%d ok=%d err=%s\n", attempt, attempts,
                        elapsedMs, r.Ok() ? 1 : 0, r.Ok() ? "-" : ErrText(r).c_str());
            std::fflush(stdout);
        }
        if (r.Ok()) {
            if (attempts > 1 && attempt > 1) {
                std::printf("[serverinfo] 第 %d/%d 次请求成功（elapsed_ms=%d）\n", attempt, attempts, elapsedMs);
                std::fflush(stdout);
            }
            break;
        }
        if (attempts == 1) break;   // 老行为：单次调用不重试、不打重试日志
        const bool transient = IsTransientServerInfoFailure(r);
        if (!transient) {
            std::printf("[serverinfo] 第 %d/%d 次请求失败: %s（不可重试类，立即返回）\n", attempt, attempts,
                        ErrText(r).c_str());
            std::fflush(stdout);
            break;
        }
        if (attempt >= attempts) {
            std::printf("[serverinfo] 第 %d/%d 次请求失败: %s（重试次数已用完）\n", attempt, attempts,
                        ErrText(r).c_str());
            std::fflush(stdout);
            break;
        }
        std::printf("[serverinfo] 第 %d/%d 次请求失败: %s\n", attempt, attempts, ErrText(r).c_str());
        std::printf("[serverinfo] %d ms 后进行第 %d/%d 次内部重发\n", kServerInfoRetryGapMs, attempt + 1,
                    attempts);
        std::fflush(stdout);
        Sleep(kServerInfoRetryGapMs);
    }
    if (!r.Ok()) {
        std::printf("  serverinfo(http) 失败: %s\n", ErrText(r).c_str());
        return si;
    }
    si.xml = r.body;

    const int httpsPort = std::atoi(XmlTag(si.xml, "HttpsPort").c_str());
    si.httpsPort = httpsPort > 0 ? httpsPort : 47984;

    // PairStatus only exists on the HTTPS endpoint (Sunshine hard-codes 0 on plain HTTP), so it
    // is read from a separate TLS call; the other fields stay from the plain response because
    // the TLS one is empty while we are still unpaired.
    if (!certPem.empty()) {
        // 这次调用偶尔会超时（本机实测过两次），而它一失败 paired 就停在默认的 false，
        // 于是明明配对过也要卡 120 秒等 PIN。重试一次就够，代价比多等两分钟小得多。
        for (int attempt = 1; attempt <= 2; ++attempt) {
            auto t = HttpGetTls(host, si.httpsPort, query, certPem, keyPem, 8000);
            if (t.Ok()) {
                si.paired = XmlTag(t.body, "PairStatus") == "1";
                /* 0.5-B6：TLS 那份才有 FsDisplayModes（主机只在已配对时下发），留一份给下面的解析用。 */
                si.xmlPaired = t.body;
                break;
            }
            std::printf("  serverinfo(https) 第 %d 次失败: %s%s\n", attempt, ErrText(t).c_str(),
                        attempt < 2 ? "，重试一次" : "，按未配对处理");
        }
    }
    si.appVersion = XmlTag(si.xml, "appversion");
    si.gfeVersion = XmlTag(si.xml, "GfeVersion");
    si.hostName = XmlTag(si.xml, "hostname");
    /* 0.5-B5：主机不报 ServerCodecModeSupport（老版本 / 编码全关）时，先用 --codec-caps-cache 带来的
       上次真实读数兜底（键=主机证书指纹，只在本机、只在读不到时用），再没有才按 SCM_H264 假设。
       缓存不是判决：真实读数每次都覆盖它，这里只填这一次的 si.codecModes。 */
    const std::string codec = XmlTag(si.xml, "ServerCodecModeSupport");
    if (!codec.empty()) {
        si.codecModes = std::atoi(codec.c_str());
    } else if (g_codecCapsCache > 0) {
        si.codecModes = g_codecCapsCache;
        std::printf("CODEC caps from cache fp=%s age=%lld (codecModes=0x%x)\n",
                    g_codecCapsFp.empty() ? "none" : g_codecCapsFp.c_str(), g_codecCapsAge,
                    si.codecModes);
        std::fflush(stdout);
    } else {
        si.codecModes = SCM_H264;
        std::printf("CODEC caps missing -> assume H264\n");
        std::fflush(stdout);
    }
    /* 0.7-C C3：不再解析 /serverinfo 的 FsDisplayModes，也不再取它的字典序第一条。
       跟随被控端改由主进程读取配对 mTLS 的 /displays，按 is_primary=true 屏的 current_mode 下发宽/高/刷新率。 */
    return si;
}

// 配对前的 TCP 探测。目的只有一个：把「根本连不上」和「连上了但主机不说话」分开，
// 界面才能给出两种不一样的提示。默认的 TCP 重传在 Windows 上能拖到 21 秒，这里自己限时。
enum class ProbeResult { Ok, Refused, Unreachable, Timeout, BadAddress };

static ProbeResult TcpProbe(const std::string& host, int port, int timeoutMs, int* errOut) {
    if (errOut) *errOut = 0;
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<unsigned short>(port));
    if (inet_pton(AF_INET, host.c_str(), &addr.sin_addr) != 1) return ProbeResult::BadAddress;

    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) {
        if (errOut) *errOut = WSAGetLastError();
        return ProbeResult::Unreachable;
    }
    u_long nonBlocking = 1;
    ioctlsocket(s, FIONBIO, &nonBlocking);

    const int rc = connect(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    if (rc == SOCKET_ERROR) {
        const int e = WSAGetLastError();
        if (e != WSAEWOULDBLOCK) {
            closesocket(s);
            if (errOut) *errOut = e;
            return ProbeResult::Refused;
        }
        fd_set writeSet, errSet;
        FD_ZERO(&writeSet);
        FD_ZERO(&errSet);
        FD_SET(s, &writeSet);
        FD_SET(s, &errSet);
        timeval tv{};
        tv.tv_sec = timeoutMs / 1000;
        tv.tv_usec = (timeoutMs % 1000) * 1000;
        const int sel = select(0, nullptr, &writeSet, &errSet, &tv);
        if (sel == 0) {   // 到点了还没有结果：按「主机没响应」算，不继续等系统重传
            closesocket(s);
            return ProbeResult::Timeout;
        }
        if (sel == SOCKET_ERROR) {
            if (errOut) *errOut = WSAGetLastError();
            closesocket(s);
            return ProbeResult::Unreachable;
        }
        int soErr = 0;
        int soLen = sizeof(soErr);
        getsockopt(s, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&soErr), &soLen);
        closesocket(s);
        if (soErr == 0) return ProbeResult::Ok;
        if (errOut) *errOut = soErr;
        if (soErr == WSAECONNREFUSED) return ProbeResult::Refused;
        if (soErr == WSAETIMEDOUT) return ProbeResult::Timeout;
        return ProbeResult::Unreachable;
    }
    closesocket(s);
    return ProbeResult::Ok;
}

// ---- 0.3-02b T01：会话建立前带宽探测（只打印，不接码率）----
// 视频流方向是 主机->客户端。客户端发 ICMP echo request，reply 沿主机->客户端 回传，
// 回包速率/丢包用于估计视频上行趋势。注意：实验 A 的 1.6 Mbps 是 TCP 单流在 25% 丢包下的
// 假象；真实 UDP 8M 档实收约 5.9 Mbps、20M 档约 15 Mbps（恒定 25% 丢包）。
// 且 ICMP 与视频 UDP(47998) 可能被中继/路由差别对待，探测值仅作趋势参考；T02 封顶前必须用
// 真实视频流丢包交叉校验。判定：p25 5–15 Mbps 可用；p25 仅 1–2 Mbps 视为 ICMP 被限速，
// 该方案不可用，需换协议或放弃。多轮爬坡 + 滑动窗口保守分位数(P25)；失败返回 0，T02 按 2000 兜底。
namespace {
struct BwStep {
    int targetKbps = 0;
    int sent = 0, recv = 0;
    int lossPct = 0;
    long long rttMedMs = 0;
    int replyKbps = 0;
};

static unsigned short BwIcmpChecksum(const unsigned char* p, int len) {
    unsigned long sum = 0;
    for (int i = 0; i + 1 < len; i += 2) sum += static_cast<unsigned short>((p[i] << 8) | p[i + 1]);
    if (len & 1) sum += p[len - 1];
    while (sum >> 16) sum = (sum & 0xffff) + (sum >> 16);
    return static_cast<unsigned short>(~sum);
}

static long long BwMedianMs(std::vector<long long> v) {
    if (v.empty()) return 0;
    std::sort(v.begin(), v.end());
    return v[v.size() / 2];
}

// raw ICMP 在部分机器/策略下需要管理员；非管理员也可能被放行（本机实测可建），
// 所以这里只做状态上报，真正的权限不足在 socket 创建失败时按 WSAEACCES 明确报错。
static bool BwIsElevated() {
    BOOL elevated = FALSE;
    HANDLE hToken = nullptr;
    if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &hToken)) {
        BYTE buf[1024];
        DWORD len = 0;
        if (GetTokenInformation(hToken, TokenElevation, buf, sizeof(buf), &len)) {
            elevated = reinterpret_cast<TOKEN_ELEVATION*>(buf)->TokenIsElevated;
        }
        CloseHandle(hToken);
    }
    return elevated != FALSE;
}

// 单轮爬坡。返回该轮保守估计 kbps（丢包<=15%、RTT 未明显恶化的最高档回包吞吐），0=没测到。
static int ProbeBwOneRound(SOCKET s, const sockaddr_in& dst, int roundIdx, std::vector<BwStep>* outSteps) {
    static const int kLadder[] = {1000, 2000, 4000, 8000, 16000, 24000};
    const int kPayload = 1200;          // ICMP payload；+28 IP/ICMP 头=1228 < 路径 MTU 1352，不分片
    const int kStepMs = 400;            // 每档发送时长
    const int kDrainMs = 180;           // 档末等在途回包
    const unsigned short kId = 0x534D;   // 'SM'
    std::vector<long long> baselineRtt;
    int roundEst = 0;

    for (int li = 0; li < static_cast<int>(sizeof(kLadder) / sizeof(kLadder[0])); ++li) {
        const int target = kLadder[li];
        BwStep st;
        st.targetKbps = target;
        const int pktBytes = kPayload + 8;
        const long long intervalUs = static_cast<long long>(pktBytes) * 8 * 1000 / target;
        std::mutex pendMtx;
        std::unordered_map<int, long long> pending;  // seq -> 发送时刻 ms
        std::vector<long long> rtts;
        std::atomic<long long> recvBytes{0};
        std::atomic<int> sentCnt{0}, recvCnt{0};
        std::atomic<bool> stopRecv{false};

        // 接收线程：select 等回包，和发送 pacing 解耦，避免收包拖住发包。
        std::thread reader([&]() {
            unsigned char buf[1500];
            while (!stopRecv.load()) {
                fd_set rf;
                FD_ZERO(&rf);
                FD_SET(s, &rf);
                timeval tv{0, 50000};
                if (select(0, &rf, nullptr, nullptr, &tv) <= 0) continue;
                sockaddr_in from{};
                int fromLen = sizeof(from);
                int n = recvfrom(s, reinterpret_cast<char*>(buf), sizeof(buf), 0,
                                 reinterpret_cast<sockaddr*>(&from), &fromLen);
                if (n < 28) continue;
                const int ipHdr = (buf[0] & 0x0f) * 4;
                if (ipHdr + 8 > n || buf[ipHdr] != 0) continue;  // 只要 ICMP echo reply
                const unsigned short rid = static_cast<unsigned short>((buf[ipHdr + 4] << 8) | buf[ipHdr + 5]);
                const unsigned short rseq = static_cast<unsigned short>((buf[ipHdr + 6] << 8) | buf[ipHdr + 7]);
                if (rid != kId) continue;
                long long rtt = -1;
                {
                    std::lock_guard<std::mutex> lk(pendMtx);
                    auto it = pending.find(rseq);
                    if (it == pending.end()) continue;
                    rtt = NowMs() - it->second;
                    pending.erase(it);
                }
                rtts.push_back(rtt);
                recvBytes.fetch_add(n - ipHdr - 8);
                recvCnt.fetch_add(1);
            }
        });

        // 发送（本线程）：按 intervalUs 精确爬坡；长间隔 sleep，短间隔自旋保精度。
        const auto stepStart = std::chrono::steady_clock::now();
        auto nextSend = stepStart;
        int seq = 0;
        while (true) {
            const auto now = std::chrono::steady_clock::now();
            const long long elapsed =
                std::chrono::duration_cast<std::chrono::milliseconds>(now - stepStart).count();
            if (elapsed >= kStepMs) break;
            if (now >= nextSend) {
                unsigned char pkt[8 + kPayload];
                std::memset(pkt, 0, sizeof(pkt));
                pkt[0] = 8;
                pkt[1] = 0;
                pkt[4] = static_cast<unsigned char>(kId >> 8);
                pkt[5] = static_cast<unsigned char>(kId & 0xff);
                pkt[6] = static_cast<unsigned char>(seq >> 8);
                pkt[7] = static_cast<unsigned char>(seq & 0xff);
                for (int i = 8; i < 8 + kPayload; ++i) pkt[i] = static_cast<unsigned char>(i & 0xff);
                const unsigned short cs = BwIcmpChecksum(pkt, sizeof(pkt));
                pkt[2] = static_cast<unsigned char>(cs >> 8);
                pkt[3] = static_cast<unsigned char>(cs & 0xff);
                const int sr = sendto(s, reinterpret_cast<const char*>(pkt), sizeof(pkt), 0,
                                      reinterpret_cast<const sockaddr*>(&dst), sizeof(dst));
                if (sr != SOCKET_ERROR) {
                    {
                        std::lock_guard<std::mutex> lk(pendMtx);
                        pending[seq] = NowMs();
                    }
                    sentCnt.fetch_add(1);
                    ++seq;
                }
                nextSend = now + std::chrono::microseconds(intervalUs);
            } else {
                long long waitUs =
                    std::chrono::duration_cast<std::chrono::microseconds>(nextSend - now).count();
                if (waitUs > 1500) std::this_thread::sleep_for(std::chrono::milliseconds(1));
                // 剩余 <1.5ms 自旋，保证高码率档 pacing 精度
            }
        }
        Sleep(kDrainMs);  // 等在途回包
        stopRecv.store(true);
        reader.join();

        st.sent = sentCnt.load();
        st.recv = recvCnt.load();
        st.lossPct = st.sent > 0 ? (100 * (st.sent - st.recv) / st.sent) : 100;
        st.rttMedMs = BwMedianMs(rtts);
        const long long totalMs = kStepMs + kDrainMs;
        st.replyKbps = totalMs > 0 ? static_cast<int>(recvBytes.load() * 8 / totalMs) : 0;
        if (li == 0) baselineRtt = rtts;
        std::printf("    轮%d 档%5d kbps: 发%4d 收%4d 丢%3d%% RTT中位%4lldms 回包吞吐%5d kbps\n",
                    roundIdx, target, st.sent, st.recv, st.lossPct, st.rttMedMs, st.replyKbps);
        std::fflush(stdout);
        if (outSteps) outSteps->push_back(st);

        // 拐点：丢包<=15% 且 RTT 未超过首档中位 2.5 倍（首档无回包则不判 RTT）
        const long long base = baselineRtt.empty() ? 0 : BwMedianMs(baselineRtt);
        const bool rttOk = base <= 0 || st.rttMedMs <= base * 2.5 + 5;
        if (st.recv > 0 && st.lossPct <= 15 && rttOk) {
            roundEst = std::max(roundEst, std::min(st.replyKbps, target));
        }
    }
    return roundEst;
}

static int ProbeBandwidthKbps(const std::string& host, int rounds) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        std::printf("BWPROBE result=fail reason=wsa_startup\n");
        return 0;
    }
    std::printf("  权限检测     : %s\n", BwIsElevated() ? "管理员（raw ICMP 可用）"
                                                         : "非管理员（若 raw ICMP 被拒会明确报 need_admin）");
    sockaddr_in dst{};
    dst.sin_family = AF_INET;
    dst.sin_port = 0;
    if (inet_pton(AF_INET, host.c_str(), &dst.sin_addr) != 1) {
        std::printf("BWPROBE result=fail reason=bad_address host=%s\n", host.c_str());
        WSACleanup();
        return 0;
    }
    SOCKET s = socket(AF_INET, SOCK_RAW, IPPROTO_ICMP);
    if (s == INVALID_SOCKET) {
        const int e = WSAGetLastError();
        if (e == WSAEACCES) {
            std::printf("BWPROBE result=fail reason=need_admin detail=raw_icmp_denied_wsa_%d"
                        "（raw ICMP 被系统拒绝，请以管理员身份运行 smcore；或改用其他探测协议）\n", e);
        } else {
            std::printf("BWPROBE result=fail reason=raw_socket_wsa_%d\n", e);
        }
        WSACleanup();
        return 0;
    }
    u_long nb = 1;
    ioctlsocket(s, FIONBIO, &nb);

    std::vector<int> samples;
    for (int r = 1; r <= rounds; ++r) {
        std::printf("  带宽探测 第 %d/%d 轮（ICMP 爬坡，回包方向=主机->客户端）\n", r, rounds);
        std::vector<BwStep> steps;
        const int est = ProbeBwOneRound(s, dst, r, &steps);
        if (est > 0) samples.push_back(est);
        Sleep(200);
    }
    closesocket(s);
    WSACleanup();

    if (samples.empty()) {
        std::printf("BWPROBE result=fail reason=no_reply（探测失败，T02 将按保守值 2000 kbps 兜底）\n");
        std::fflush(stdout);
        return 0;
    }
    std::sort(samples.begin(), samples.end());
    // 滑动窗口保守分位数：P25（样本少取最小），绝不拿单次采样直接改码率。
    int p25 = samples[samples.size() / 4];
    if (samples.size() == 1) p25 = samples[0];
    std::printf("BWPROBE result=ok rounds=%d samples=", static_cast<int>(samples.size()));
    for (size_t i = 0; i < samples.size(); ++i) {
        std::printf("%s%d", i ? "," : "", samples[i]);
    }
    std::printf(" p25=%d kbps（T01 只打印，尚未接入码率封顶）\n", p25);
    std::fflush(stdout);
    return p25;
}
// 0.3-02b T03：命令行入口已移除（ICMP 回显通道实测正反两向被压在 16.5Mbps，与链路容量无关）。
// 实现保留但不再可调用；下面指针仅用于消除未引用静态函数告警，不提供任何入口。
static const void* g_keepBwProbeImpl = reinterpret_cast<const void*>(&ProbeBandwidthKbps);
}  // namespace

// NoResponse = 连接建起来了（或探到了 47989），但配对握手没等到主机回话：
// 和「PIN 不对」不是一回事，界面要分别提示。
enum class PairOutcome { Paired, PinWrong, Failed, AlreadyInProgress, NoResponse };

static PairOutcome PairWithPin(const std::string& host, int httpsPort, const std::string& uid,
                               const Identity& id, const std::string& deviceName, const std::string& pin,
                               int waitMs, const LocalAuth& auth, std::string* serverCertPemOut) {
    const std::string prefix = "/pair?uniqueid=" + uid + "&uuid=" + RandomHex(16) +
                               "&devicename=" + deviceName + "&updateState=1";

    Bytes salt, saltBytes;
    if (!RandomBytes(&salt, 16)) {
        std::printf("  配对失败: 随机数生成失败\n");
        return PairOutcome::Failed;
    }
    std::string saltedPin(salt.begin(), salt.end());
    saltedPin += pin;
    Bytes hash;
    Sha256(Bytes(saltedPin.begin(), saltedPin.end()), &hash);
    unsigned char aesKey[16];
    std::memcpy(aesKey, hash.data(), 16);

    // Stage 1: hand over our certificate, receive the host certificate.
    const std::string certHex = HexEncode(Bytes(
        reinterpret_cast<const unsigned char*>(id.CertPem().data()),
        reinterpret_cast<const unsigned char*>(id.CertPem().data()) + id.CertPem().size()));

    // 0.3-10：目标是本机、并且本机令牌读得到时，PIN 由本程序自己递进主机（和主机 PIN 页
    // 同一个后端 /api/pin），不弹浏览器、不点网页；跨机没有令牌，批准仍在主机侧完成。
    // 批准必须发生在 /pair 请求开着的时候，所以先起请求、再喂 PIN。
    HttpResponse r1;
    if (auth.enabled()) {
        std::mutex startLock;
        HttpResponse started;
        std::thread worker([&] {
            auto res = HttpGetPlain(host, 47989,
                                    prefix + "&phrase=getservercert&salt=" + HexEncode(salt) + "&clientcert=" + certHex,
                                    waitMs, 15);   // the host holds this open until the PIN is approved
            std::lock_guard<std::mutex> guard(startLock);
            started = res;
        });
        std::string why = "没有拿到本机管理面的响应";
        if (ApproveLocalPin(pin, deviceName, auth, &why)) {
            std::printf("  PIN 已通过本机管理面 /api/pin 递进主机（令牌来自 %s）\n", auth.tokenPath.c_str());
        } else {
            std::printf("  本机自动批准未成功：%s\n", why.c_str());
        }
        std::fflush(stdout);
        worker.join();
        std::lock_guard<std::mutex> guard(startLock);
        r1 = started;
    } else {
        r1 = HttpGetPlain(host, 47989,
                          prefix + "&phrase=getservercert&salt=" + HexEncode(salt) + "&clientcert=" + certHex,
                          waitMs, 15);   // Sunshine holds this open until someone approves the PIN on the host
    }
    if (!r1.Ok()) {
        std::printf("  配对第 1 步失败: %s\n", ErrText(r1).c_str());
        // status==0 = 连传输都没完成（等批准超时 / 连接被掐），不是 PIN 的问题。
        return r1.status == 0 ? PairOutcome::NoResponse : PairOutcome::Failed;
    }
    if (r1.body.find("already exists") != std::string::npos) {
        std::printf("  配对第 1 步：主机还占着上一次没做完的配对会话（客户端被中断时会这样）\n");
        return PairOutcome::AlreadyInProgress;
    }
    const std::string statusMsg = XmlTag(r1.body, "status_message");
    if (XmlTag(r1.body, "paired") != "1") {
        std::printf("  配对第 1 步：主机拒绝（paired=0%s%s）\n",
                    statusMsg.empty() ? "" : "，", statusMsg.c_str());
        return PairOutcome::Failed;
    }
    Bytes plain;
    if (!XmlTagHex(r1.body, "plaincert", &plain) || plain.empty()) {
        if (r1.body.find("already exists") != std::string::npos) {
            std::printf("  配对第 1 步：主机还占着上一次没做完的配对会话（客户端被中断时会这样）\n");
        } else {
            std::printf("  配对第 1 步：没拿到主机证书，主机可能正在被另一台设备配对\n");
        }
        return PairOutcome::AlreadyInProgress;
    }
    *serverCertPemOut = std::string(plain.begin(), plain.end());
    std::printf("  [+%lldms] 配对第 1 步 OK：已收到主机证书\n", NowMs());
    bool certSent = false;   // set right before step 4, after which the host holds our cert
    auto failClean = [&](PairOutcome o) {
        // Only from step 4 on has the host actually stored our certificate, so only then is there
        // anything to unpair. Before that the host-side pending request is left for its own timeout.
        if (certSent) UnpairByName(auth, deviceName, true);
        return o;
    };


    // Stage 2: prove we know the PIN (the host blocks here until someone types it in its web UI).
    Bytes challenge;
    if (!RandomBytes(&challenge, 16)) return PairOutcome::Failed;
    Bytes encChallenge;
    Aes128EcbEncrypt(aesKey, challenge, &encChallenge);
    auto r2 = HttpGetPlain(host, 47989, prefix + "&clientchallenge=" + HexEncode(encChallenge), 120000);
    if (!r2.Ok() || XmlTag(r2.body, "paired") != "1") {
        std::printf("  [+%lldms] 配对第 2 步失败：%s（status=%d body=%s）\n", NowMs(),
                    (r2.err.empty() ? std::string("主机返回失败（PIN 未输入或超时）") : r2.err).c_str(),
                    r2.status, r2.body.substr(0, 300).c_str());
        // 主机给了 HTTP 响应但 paired=0：这就是 PIN 对不上（Sunshine 会回 200/503 + paired=0）。
        // 完全没有响应（status=0）：主机没回话，别误报成 PIN 错。
        return failClean(r2.status == 0 ? PairOutcome::NoResponse : PairOutcome::PinWrong);
    }
    Bytes challengeResp, decrypted;
    if (!XmlTagHex(r2.body, "challengeresponse", &challengeResp) ||
        !Aes128EcbDecrypt(aesKey, challengeResp, &decrypted) || decrypted.size() < 48) {
        std::printf("  配对第 2 步：challengeresponse 解析失败（status=%d, resp=%zu B, dec=%zu B）\n",
                    r2.status, challengeResp.size(), decrypted.size());
        std::printf("    body: %s\n", r2.body.c_str());
        return failClean(PairOutcome::Failed);
    }
    std::printf("  配对第 2 步 OK：主机已接受 PIN\n");

    // Stage 3: our response hash -> host pairing secret.
    Bytes clientSecret;
    if (!RandomBytes(&clientSecret, 16)) return PairOutcome::Failed;
    Bytes serverResponse(decrypted.begin(), decrypted.begin() + 32);
    Bytes certSig;
    if (!Identity::CertSignature(id.CertPem(), &certSig)) {
        std::printf("  配对第 3 步：读不出自己证书的签名\n");
        return failClean(PairOutcome::Failed);
    }

    Bytes resp;
    resp.assign(decrypted.begin() + 32, decrypted.begin() + 48);
    resp.insert(resp.end(), certSig.begin(), certSig.end());
    resp.insert(resp.end(), clientSecret.begin(), clientSecret.end());
    Bytes respHash, encRespHash;
    Sha256(resp, &respHash);
    Aes128EcbEncrypt(aesKey, respHash, &encRespHash);

    auto r3 = HttpGetPlain(host, 47989, prefix + "&serverchallengeresp=" + HexEncode(encRespHash), 15000);
    if (!r3.Ok() || XmlTag(r3.body, "paired") != "1") {
        std::printf("  配对第 3 步失败\n");
        return failClean(PairOutcome::Failed);
    }
    Bytes pairingSecret;
    if (!XmlTagHex(r3.body, "pairingsecret", &pairingSecret) || pairingSecret.size() <= 16) {
        std::printf("  配对第 3 步：pairingsecret 缺失\n");
        return failClean(PairOutcome::Failed);
    }
    Bytes serverSecret(pairingSecret.begin(), pairingSecret.begin() + 16);
    Bytes serverSig(pairingSecret.begin() + 16, pairingSecret.end());
    if (!Identity::VerifySha256(*serverCertPemOut, serverSecret, serverSig)) {
        std::printf("  配对第 3 步：主机签名校验失败（疑似中间人）\n");
        return failClean(PairOutcome::Failed);
    }

    // PIN check: SHA256(ourChallenge || HOST cert signature || hostSecret) == serverResponse.
    // Careful: the host hashed its OWN certificate's ASN.1 signature here (see Sunshine's
    // clientchallenge); our certificate signature is only used in the hash we send back below.
    Bytes hostCertSig;
    if (!Identity::CertSignature(*serverCertPemOut, &hostCertSig)) {
        std::printf("  配对第 3 步：读不出主机证书的签名\n");
        return failClean(PairOutcome::Failed);
    }
    Bytes expect = challenge;
    expect.insert(expect.end(), hostCertSig.begin(), hostCertSig.end());
    expect.insert(expect.end(), serverSecret.begin(), serverSecret.end());
    Bytes expectHash;
    Sha256(expect, &expectHash);
    if (expectHash != serverResponse) {
        std::printf("  配对第 3 步：PIN 不匹配（网页里输入的 PIN 和 --pin 不一致）\n");
        return failClean(PairOutcome::PinWrong);
    }

    // Stage 4: our half of the pairing secret.
    Bytes mySig;
    std::string signErr;
    if (!id.SignSha256(clientSecret, &mySig, &signErr)) {
        std::printf("  配对第 4 步：签名失败 %s\n", signErr.c_str());
        return failClean(PairOutcome::Failed);
    }
    Bytes clientPairingSecret = clientSecret;
    clientPairingSecret.insert(clientPairingSecret.end(), mySig.begin(), mySig.end());
    certSent = true;
    auto r4 = HttpGetPlain(host, 47989, prefix + "&clientpairingsecret=" + HexEncode(clientPairingSecret), 15000);
    if (!r4.Ok() || XmlTag(r4.body, "paired") != "1") {
        std::printf("  配对第 4 步失败\n");
        return failClean(PairOutcome::Failed);
    }

    // Stage 5: the host answers this with HTTP 200 and an empty body — it has already stored our
    // certificate in step 4 (Sunshine: `phrase=pairchallenge` returns paired=1 unconditionally),
    // so 200 is the success signal. The body is not a reliable indicator, hence the /serverinfo
    // re-check below, which is what actually proves the host registered THIS certificate.
    auto r5 = HttpGetTls(host, httpsPort, prefix + "&phrase=pairchallenge", id.CertPem(), id.KeyPem(), 15000);
    if (!r5.Ok()) {
        std::printf("  配对第 5 步失败：HTTP %d%s，body %zu B\n", r5.status,
                    r5.err.empty() ? "" : ("（" + r5.err + "）").c_str(), r5.body.size());
        failClean(PairOutcome::Failed);
        return PairOutcome::Failed;
    }
    std::printf("  配对第 5 步 OK（HTTP %d，body %zu B；这一步只看状态码，body 不作为判定依据）\n",
                r5.status, r5.body.size());

    // The host publishes the new certificate synchronously, but its HTTPS trust store and state
    // file can lag a moment behind step 5 (and a freshly approved device may still be marked
    // "not enabled" for a second). Poll instead of failing the first probe.
    bool verified = false;
    for (int attempt = 1; attempt <= 6; ++attempt) {
        auto check = HttpGetTls(host, httpsPort, "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16),
                                id.CertPem(), id.KeyPem(), 8000);
        if (!check.Ok()) {
            std::printf("  配对复核 %d：/serverinfo 请求出错（%s）\n", attempt, ErrText(check).c_str());
        } else if (XmlTag(check.body, "PairStatus") == "1") {
            std::printf("  配对复核 OK：HTTPS /serverinfo 用我们的证书访问，PairStatus=1\n");
            verified = true;
            break;
        } else {
            std::string extra;
            if (attempt == 1) extra = ": " + check.body.substr(0, 160);
            std::printf("  配对复核 %d：PairStatus=%s（body %zu B）%s\n", attempt,
                        XmlTag(check.body, "PairStatus").c_str(), check.body.size(), extra.c_str());
        }
        std::fflush(stdout);
        std::this_thread::sleep_for(std::chrono::milliseconds(1000));
    }
    if (!verified) {
        std::printf("  配对复核失败：6 次探测都没有拿到 PairStatus=1\n");
        return failClean(PairOutcome::Failed);
    }
    return PairOutcome::Paired;
}

struct AppEntry {
    int id = 0;
    std::string name;
};

static std::vector<AppEntry> FetchAppList(const std::string& host, int httpsPort, const std::string& uid,
                                          const Identity& id) {
    std::vector<AppEntry> apps;
    auto r = HttpGetTls(host, httpsPort, "/applist?uniqueid=" + uid + "&uuid=" + RandomHex(16),
                        id.CertPem(), id.KeyPem(), 8000);
    if (!r.Ok()) {
        std::printf("  applist 失败: %s\n", ErrText(r).c_str());
        return apps;
    }
    size_t pos = 0;
    while (true) {
        size_t a = r.body.find("<App>", pos);
        if (a == std::string::npos) break;
        size_t b = r.body.find("</App>", a);
        if (b == std::string::npos) break;
        std::string block = r.body.substr(a, b - a);
        pos = b + 1;
        AppEntry e;
        e.id = std::atoi(XmlTag(block, "ID").c_str());
        e.name = XmlTag(block, "AppTitle");
        apps.push_back(e);
    }
    return apps;
}

// ------------------------------------------------------------------ streaming

// Path MTU, not the nominal one. A->C rides an EasyTier tunnel: its adapter advertises 1352
// bytes, but anything above ~1329 is silently black-holed (no ICMP ever comes back, the datagram
// just disappears). With the 1392-byte default, every video packet is 1392 + 12 RTP + 8 UDP +
// 20 IP = 1432 bytes, so the IP layer fragments every one of them and one lost fragment kills
// the whole frame -> ~22 fps while the host keeps encoding at 60.
//
// The probe is ICMP echo with the DF bit set: a reply means the whole datagram made it, a
// timeout means "too big for this path (or ICMP blocked)". Binary search over total IP size,
// then the video packet gets MTU - 40 (the same 40 bytes of headers).
static bool IcmpFitsDf(IPAddr dst, unsigned payload) {
    HANDLE icmp = IcmpCreateFile();
    if (icmp == INVALID_HANDLE_VALUE) return false;
    IP_OPTION_INFORMATION opt{};
    opt.Ttl = 128;
    opt.Flags = IP_FLAG_DF;
    std::vector<unsigned char> data(payload > 0 ? payload : 1, 0x5A);
    std::vector<unsigned char> reply(sizeof(ICMP_ECHO_REPLY) + 8 + payload + 64);
    DWORD n = IcmpSendEcho(icmp, dst, data.data(), static_cast<WORD>(payload), &opt, reply.data(),
                           static_cast<DWORD>(reply.size()), 400);
    IcmpCloseHandle(icmp);
    return n > 0;
}

// Total IP datagram size (header included) that survives the path, 0 when it cannot be measured.
static unsigned ProbePathMtu(const std::string& host, bool* measured) {
    *measured = false;
    IPAddr dst = inet_addr(host.c_str());
    if (dst == INADDR_NONE) return 0;
    if (!IcmpFitsDf(dst, 1024 - 28)) return 0;   // even the floor fails: ICMP blocked / host down
    unsigned lo = 1024, hi = 1500;               // lo fits, hi is assumed not to
    for (int guard = 0; guard < 12 && lo + 1 < hi; ++guard) {
        const unsigned mid = (lo + hi) / 2;
        if (IcmpFitsDf(dst, mid - 28)) lo = mid;
        else hi = mid;
    }
    *measured = true;
    return lo;
}

// What the interface that actually routes to the host reports (EasyTier says 1352 here).
static unsigned RouteInterfaceMtu(const std::string& host) {
    struct sockaddr_in sa {};
    sa.sin_family = AF_INET;
    sa.sin_addr.s_addr = inet_addr(host.c_str());
    unsigned long bestIf = 0;
    if (GetBestInterface(sa.sin_addr.s_addr, &bestIf) != NO_ERROR) return 0;
    MIB_IF_ROW2 row{};
    row.InterfaceIndex = bestIf;
    if (GetIfEntry2(&row) != NO_ERROR) return 0;
    return static_cast<unsigned>(row.Mtu);
}

struct PacketSizePlan {
    int packetSize = 1200;
    unsigned pathMtu = 0;       // 0 = not measured
    unsigned ifMtu = 0;
};

static PacketSizePlan PlanPacketSize(const std::string& host, int forced, bool probe) {
    PacketSizePlan p;
    if (forced > 0) {
        p.packetSize = forced;
        std::printf("  MTU 探测     : 跳过（--packet-size %d 手动指定）\n", forced);
        std::fflush(stdout);
        return p;
    }
    WSADATA wsa{};
    WSAStartup(MAKEWORD(2, 2), &wsa);
    p.ifMtu = RouteInterfaceMtu(host);
    if (!probe) {
        std::printf("  MTU 探测     : 跳过（--no-mtu-probe），packetSize=1200（兜底值）\n");
        std::fflush(stdout);
        return p;
    }
    bool measured = false;
    p.pathMtu = ProbePathMtu(host, &measured);
    if (measured && p.pathMtu >= 1024) {
        // Same 40-byte header budget the customer-facing default (1392) was derived from.
        p.packetSize = static_cast<int>(p.pathMtu) - 40;
        if (p.packetSize > 1392) p.packetSize = 1392;
        if (p.packetSize < 1024) p.packetSize = 1024;
        std::printf("  MTU 探测     : 接口 MTU=%u，实测路径 MTU=%u（ICMP+DF）-> packetSize=%d"
                    "（总包 %d 字节）\n",
                    p.ifMtu, p.pathMtu, p.packetSize, p.packetSize + 40);
    } else if (p.ifMtu >= 1100) {
        // No ICMP verdict (host firewall or a black hole that swallows everything): trust the
        // tunnel interface but still stay under it, and never go back to the fragmented default.
        const unsigned cap = p.ifMtu - 80;   // 40 headers + 40 tunnel-line uncertainty
        p.packetSize = static_cast<int>(cap > 1392 ? 1392 : cap);
        std::printf("  MTU 探测     : ICMP 无回应，退回接口 MTU=%u -> packetSize=%d（保守 80 字节余量）\n",
                    p.ifMtu, p.packetSize);
    } else {
        p.packetSize = 1200;
        std::printf("  MTU 探测     : 测不到（接口 MTU=%u），用兜底 packetSize=1200\n", p.ifMtu);
    }
    std::fflush(stdout);
    return p;
}

// Sunshine keeps "an app is running" until someone tells it to stop; LiStopConnection alone
// leaves the host busy (and every later /launch then fails with 400). Moonlight-qt calls
// HTTPS /cancel for exactly this, so we do the same.
//
// The TLS call right after a stream teardown sometimes comes back with an empty response (the
// host's HTTPS listener is still busy closing the previous session), so retry a few times and
// fall back to the local management API's "close app", which goes through a different connection.
static bool CloseAppViaLocalApi(const LocalAuth& auth, bool verbose) {
    if (!auth.enabled()) return false;
    auto res = LocalApiCall(auth, "/api/apps/close", "POST", "{}");
    if (verbose) {
        std::printf("  /api/apps/close -> status=%d body=%s\n", res.status, res.body.c_str());
        std::fflush(stdout);
    }
    return res.Ok();
}

static bool QuitApp(const std::string& host, int httpsPort, const std::string& uid, const Identity& id,
                    bool verbose, const LocalAuth* auth = nullptr) {
    for (int attempt = 1; attempt <= 3; ++attempt) {
        auto r = HttpGetTls(host, httpsPort, "/cancel?uniqueid=" + uid + "&uuid=" + RandomHex(16),
                            id.CertPem(), id.KeyPem(), 15000);
        const std::string code = XmlTag(r.body, "cancel");
        const bool ok = r.Ok() && code == "1";
        if (verbose) {
            std::printf("  /cancel 第 %d 次 -> status=%d cancel=%s%s\n", attempt, r.status, code.c_str(),
                        r.err.empty() ? "" : (" err=" + r.err).c_str());
            std::fflush(stdout);
        }
        if (ok) return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(1200));
    }
    if (auth && CloseAppViaLocalApi(*auth, verbose)) {
        if (verbose) std::printf("  /cancel 不通，改用本机管理 API 关掉了主机上的应用\n");
        return true;
    }
    return false;
}

// ---- T06-1：Sunshine 的码率记账 ----
// Sunshine 把客户端发的 x-ml-video.configuredBitrateKbps 当成**整条流的总预算**，在
// rtsp.cpp 的 ANNOUNCE 处理里依次扣三笔，剩下的数字才交给编码器（video.cpp 的
// "Streaming bitrate is N"）：
//   1) 除以 100/(100 - fec_percentage)：默认 fec_percentage=20，等于只剩 80%；
//   2) 减音频：HIGH_QUALITY ? 256 : 96 乘以声道数（我们立体声 + Host 头不是 0.0.0.0
//      → Sunshine 判为高质量，512 kbps）；
//   3) 再减 500 kbps 的 A/V 包头与控制流开销。
// 所以「要 20000」在主机侧只有 20000×0.8−512−500 = 14988。
// 注意：ANNOUNCE 里那三行 16000（initial/minimum/maximumBitrateKbps）是
// moonlight-common-c 自己按 0.8× 预留 FEC 余量写进去的（SdpGenerator.c:346），
// Sunshine 只要 configuredBitrateKbps 非 0 就不看它们，不是「我们没填被默认值盖掉」。
static const int kSunFecPercent = 20;     // Sunshine 默认 fec_percentage
static const int kSunAudioKbps = 512;     // 2ch × 256（高质量）
static const int kSunOverheadKbps = 500;  // 包头 + 控制流

// 复刻 rtsp.cpp 的三步扣减（含两处上限：音频最多扣 20%、开销最多扣 10%）
static int SunshineVideoKbps(int controlKbps) {
    if (controlKbps <= 0) return 0;
    std::int64_t b = controlKbps;
    if (kSunFecPercent <= 80) {
        b = (std::int64_t) (b / (100.0f / (100 - kSunFecPercent)));
    }
    b -= std::min<std::int64_t>(kSunAudioKbps, b / 5);
    b -= std::min<std::int64_t>(kSunOverheadKbps, b / 10);
    return (int) b;
}

struct BitratePlan {
    int controlKbps;  // 真正塞进 cfg.bitrate 的值
    int videoKbps;    // 主机侧预期视频码率上限
};

// asVideo=true：把用户给的数字当「视频码率」，反算控制值，让主机恰好停在用户要的数上。
static BitratePlan PlanBitrate(int requestedKbps, bool asVideo) {
    BitratePlan p{};
    if (!asVideo) {
        p.controlKbps = requestedKbps;
        p.videoKbps = SunshineVideoKbps(requestedKbps);
        return p;
    }
    // 初值：把三笔扣减加回去再除以 FEC 比例，然后二分/微调几个 kbps 命中整数截断
    int c = (int) ((requestedKbps + kSunAudioKbps + kSunOverheadKbps) * 100.0 / (100 - kSunFecPercent));
    for (int i = 0; i < 64 && c > 0; ++i) {
        const int v = SunshineVideoKbps(c);
        if (v == requestedKbps) break;
        c += (v < requestedKbps) ? 1 : -1;
    }
    p.controlKbps = c;
    p.videoKbps = SunshineVideoKbps(c);
    return p;
}

// 返回进程退出码口径：0=串流正常结束（出过帧）；21=初始化超时/未出帧（main 原样透传）；
// 1=其它启动失败（main 保留交互式重试提示的老行为）。
static int StartStream(const ServerInfo& si, const std::string& host, const std::string& uid,
                        const Identity& id, int requestedAppId, int width, int height, int fps,
                        int videoFormats, int controlBitrate, int runSeconds, const LocalAuth& auth,
                        HWND hostWindow, sml::EmbedHost* embed,
                        int forcedPacketSize = 0, bool mtuProbe = true, bool noAudio = false,
                        bool muteHost = true, int panelAudioCfg = AUDIO_CONFIGURATION_STEREO) {
    g_sessionSeq.fetch_add(1);
    ResetVstatWindow();
    ResetVstat1Window();
    // 0.6-B1：自动重连/重启开始串流前，先把桌面级输入状态兜底还原（裁剪/旧透明光标）。
    sml::RestoreDesktopInputState("开始串流");
    g_chromeOverWant.store(false);
    int appId = requestedAppId;
    int appKind = (int)sml::InputPump::AppKind::Unknown;
    g_appKindWant.store(appKind);
    if (appId < 0) {
        auto apps = FetchAppList(host, si.httpsPort, uid, id);
        if (apps.empty()) {
            std::printf("  拿不到应用列表，退回 appid=0（智能档按 app=unknown 处理）\n");
            appId = 0;
            appKind = (int)sml::InputPump::AppKind::Unknown;
        } else {
            appId = -1;
            std::printf("  可用应用:\n");
            auto isDesktopName = [](const std::string& n) {
                std::string lower = n;
                for (auto& c : lower) c = static_cast<char>(::tolower(static_cast<unsigned char>(c)));
                return lower == "desktop" || n.find("桌面") != std::string::npos;
            };
            for (const auto& a : apps) {
                std::printf("    id=%-4d %s\n", a.id, a.name.c_str());
                if (appId < 0 && isDesktopName(a.name)) appId = a.id;
            }
            if (appId < 0) appId = apps.front().id;
            for (const auto& a : apps) {
                if (a.id == appId) {
                    appKind = isDesktopName(a.name) ? (int)sml::InputPump::AppKind::Desktop
                                                    : (int)sml::InputPump::AppKind::NonDesktop;
                    break;
                }
            }
        }
    }
    g_appKindWant.store(appKind);
    std::printf("  使用 appid=%d appKind=%s（智能档 S6）\n", appId,
                appKind == (int)sml::InputPump::AppKind::Desktop ? "desktop"
                : appKind == (int)sml::InputPump::AppKind::NonDesktop ? "non_desktop" : "unknown");

    STREAM_CONFIGURATION cfg;
    LiInitializeStreamConfiguration(&cfg);
    cfg.width = width;
    cfg.height = height;
    cfg.fps = fps;
    cfg.bitrate = controlBitrate;
    const PacketSizePlan plan = PlanPacketSize(host, forcedPacketSize, mtuProbe);
    cfg.packetSize = plan.packetSize;
    cfg.streamingRemotely = STREAM_CFG_LOCAL;   // EasyTier keeps 192.0.2.x on-link
    // --no-audio：同一台机器开第二路串流时必须关，否则两份系统音频同时播会叠音（实测）。
    // 0 表示"不要音频"，主机那边连 opus 流都不发。
    const int audioCfg = noAudio ? 0 : panelAudioCfg;
    cfg.audioConfiguration = audioCfg;

    // 主机在 /serverinfo 的 ServerCodecModeSupport 里没报的编码家族，先降级再连：否则库要到
    // RTSP 阶段才丢一句 "No mutually supported video codec found"，整个连接直接失败（实测 C 机
    // 是 AMD 的 h264_amf/hevc_amf，没有 AV1，请求 --codec av1 就是这么挂的）。
    // 只检查"家族"是否存在；4:4:4 不看这几个 bit，因为主机即使能编 444 也未必在 codecModes 里报。
    /* 0.5-B5：主机编码能力的位定义只认主机那一套，出处固定：
       主机仓 third-party/moonlight-common-c/src/Limelight.h:806-822（SCM_* 常量），
       主机填这个值的代码在主机仓 src/nvhttp.cpp:562-590（codec_mode_flags，起手固定 SCM_H264）。
       以前这里多认了 0x1000 / 0x2000 两个位，那两个在 Limelight.h 里不是 AV1（脏位，假阳性来源），已删；
       AV1 的 4:4:4 两档（0x200000 / 0x400000）单列成 HOST_AV1_444，只给 444 判断用，家族判定不加它。 */
    {
        const int HOST_H264 = 0x1;                        // SCM_H264
        const int HOST_HEVC = 0x100 | 0x200;              // SCM_HEVC / SCM_HEVC_MAIN10
        const int HOST_AV1 = 0x10000 | 0x20000;           // SCM_AV1_MAIN8 / SCM_AV1_MAIN10
        const int HOST_AV1_444 = 0x200000 | 0x400000;     // SCM_AV1_HIGH8_444 / SCM_AV1_HIGH10_444
        const int FAM_AV1 = VIDEO_FORMAT_AV1_MAIN8 | VIDEO_FORMAT_AV1_MAIN10 |
                            VIDEO_FORMAT_AV1_HIGH8_444 | VIDEO_FORMAT_AV1_HIGH10_444;
        const int FAM_HEVC = VIDEO_FORMAT_H265 | VIDEO_FORMAT_H265_MAIN10 |
                             VIDEO_FORMAT_H265_REXT8_444 | VIDEO_FORMAT_H265_REXT10_444;
        const bool want444 = (videoFormats & (VIDEO_FORMAT_H264_HIGH8_444 |
                                              VIDEO_FORMAT_H265_REXT8_444 |
                                              VIDEO_FORMAT_H265_REXT10_444 |
                                              VIDEO_FORMAT_AV1_HIGH8_444 |
                                              VIDEO_FORMAT_AV1_HIGH10_444)) != 0;
        const bool wantHdr = (videoFormats & VIDEO_FORMAT_MASK_10BIT) != 0;
        /* 0.5-B5：AV1 的 4:4:4 两档只在这里按主机报的位写一行观察日志，不参与选档
           （主机即使能编 444 也未必在 codecModes 里报；444/HDR 档位本卡不宣称已验证）。 */
        if (want444) {
            std::printf("CODEC precheck av1_444 host_support=%s (codecModes=0x%x)\n",
                        ((si.codecModes & HOST_AV1_444) != 0) ? "yes" : "no", si.codecModes);
            std::fflush(stdout);
        }
        /* 0.3-06y / 0.5-B4 / 0.5-B5：这是「预检」不是「撞墙后重试」。--codec 指定的单一编码在
           主机 /serverinfo 的 codecModes 里没报时，这里在填 config 阶段（会话还没起）就按固定链
           av1 → hevc → h264 定下本次要用的家族，并打 precheck 行；退到底（连 h264 位都没有）才报错
           终止（退出码 24，保留但实际不可达——主机侧 nvhttp.cpp:562 起手固定 SCM_H264）。
           0.5-B4 口径变更：不再保证「客户端请求的编码 = 主机实际跑的编码」，显式档允许降一档并提示一次，
           0.3-06y 那条「必须相等」的红线在本条被推翻（拍板见 docs/0.5-B4-evidence/结论.md）。
           降档只对本次会话生效，不改用户设置、不写盘。auto / --codec-order 不走这里。 */
        if (g_codecExplicit) {
            const bool wantAv1 = (videoFormats & FAM_AV1) != 0;
            const bool wantHevc = (videoFormats & FAM_HEVC) != 0;
            const std::string reqFam = wantAv1 ? "av1" : (wantHevc ? "hevc" : "h264");
            const bool hostOk = wantAv1 ? ((si.codecModes & HOST_AV1) != 0)
                                        : (wantHevc ? ((si.codecModes & HOST_HEVC) != 0)
                                                    : ((si.codecModes & HOST_H264) != 0));
            if (hostOk) {
                std::printf("CODEC precheck requested=%s host_support=yes -> using=%s (codecModes=0x%x)\n",
                            g_codecName.c_str(), reqFam.c_str(), si.codecModes);
                std::fflush(stdout);
            } else {
                std::printf("CODEC precheck requested=%s host_support=no (codecModes=0x%x)\n",
                            reqFam.c_str(), si.codecModes);
                // 固定链里排在请求家族后面的那些；h264 是地板，没有更低的档
                const char* kChain[3] = { "av1", "hevc", "h264" };
                const int startIdx = (reqFam == "av1") ? 1 : (reqFam == "hevc" ? 2 : 3);
                std::string chosen;
                for (int i = startIdx; i < 3; ++i) {
                    const std::string fam = kChain[i];
                    const bool ok = (fam == "av1")   ? ((si.codecModes & HOST_AV1) != 0)
                                  : (fam == "hevc")  ? ((si.codecModes & HOST_HEVC) != 0)
                                                     : ((si.codecModes & HOST_H264) != 0);
                    if (ok) { chosen = fam; break; }
                    std::printf("CODEC precheck skip=%s host_support=no (codecModes=0x%x)\n",
                                fam.c_str(), si.codecModes);
                }
                if (chosen.empty()) {
                    std::printf("  终止会话：--codec %s 是显式指定的编码，主机连能退档的家族都没报，"
                                "没有任何可用编码（退出码 24）\n", g_codecName.c_str());
                    std::fflush(stdout);
                    return 24;
                }
                videoFormats = BuildVideoFormatMask(chosen, want444 ? 444 : 420, wantHdr);
                std::printf("CODEC precheck requested=%s -> using=%s (codecModes=0x%x)\n",
                            reqFam.c_str(), chosen.c_str(), si.codecModes);
                std::printf("  显式编码预检：主机没报 %s，本次会话按 %s 请求（只本次生效，下次仍按你的设置请求）\n",
                            reqFam.c_str(), chosen.c_str());
                std::fflush(stdout);
            }
        } else if (!g_codecOrder.empty()) {
            /* 0.3-40：按用户给的顺序挨个看主机报的能力。只请求一个家族，主机再按 SDP 协商；
               主机没报的家族直接跳过并写日志——顺序是「先试谁」，不是「一定能给」。
               这一段和下面的两段降级是同一套判断，只是不再写死 AV1→HEVC→H264。 */
            const int colorBits = want444 ? 444 : 420;
            std::vector<std::string> cands = SplitDecoderList(g_codecOrder);
            std::string chosen;
            for (size_t i = 0; i < cands.size(); ++i) {
                const std::string& fam = cands[i];
                bool hostOk = false;
                if (fam == "av1") hostOk = (si.codecModes & HOST_AV1) != 0;
                else if (fam == "hevc") hostOk = (si.codecModes & HOST_HEVC) != 0;
                else if (fam == "h264") hostOk = true;
                if (hostOk) {
                    chosen = fam;
                    std::printf("CODEC order try=%s host_support=yes -> selected=%s (codecModes=0x%x)\n",
                                fam.c_str(), fam.c_str(), si.codecModes);
                    break;
                }
                std::printf("CODEC order try=%s host_support=no (codecModes=0x%x) -> next=%s\n",
                            fam.c_str(), si.codecModes,
                            (i + 1 < cands.size()) ? cands[i + 1].c_str() : "none");
            }
            if (chosen.empty()) {
                chosen = "h264";
                std::printf("CODEC order 顺序里没有主机支持的格式，最后仍按 H.264 请求（主机协商结果为准）\n");
            }
            videoFormats = BuildVideoFormatMask(chosen, colorBits, wantHdr);
            std::printf("CODEC request=%s order=%s（主机最终用哪种看 SDP 协商）\n",
                        chosen.c_str(), g_codecOrder.c_str());
            std::fflush(stdout);
        } else if ((videoFormats & FAM_AV1) && !(si.codecModes & HOST_AV1)) {
            std::printf("  [自动降级] 主机没报 AV1（codecModes=0x%x）：改用 HEVC %s\n", si.codecModes,
                        want444 ? (wantHdr ? "4:4:4 10-bit" : "4:4:4")
                                : (wantHdr ? "Main10" : "4:2:0"));
            videoFormats = want444 ? (wantHdr ? VIDEO_FORMAT_H265_REXT10_444 : VIDEO_FORMAT_H265_REXT8_444)
                                   : (wantHdr ? VIDEO_FORMAT_H265_MAIN10 : VIDEO_FORMAT_H265);
        }
        if (g_codecOrder.empty() && (videoFormats & FAM_HEVC) && !(si.codecModes & HOST_HEVC)) {
            std::printf("  [自动降级] 主机没报 HEVC（codecModes=0x%x）：改用 H.264 4:2:0\n",
                        si.codecModes);
            videoFormats = VIDEO_FORMAT_H264;
        }
    }
    cfg.supportedVideoFormats = videoFormats;   // T06 任务 4：由 --codec/--color 决定，见下
    cfg.encryptionFlags = ENCFLG_ALL;

    // Never leave the remote-input key zeroed: the handshake would "succeed" and then quietly
    // fail validation (black picture / check failures).
    Bytes riKey, riKeyId;
    if (!RandomBytes(&riKey, 16) || !RandomBytes(&riKeyId, 4)) {
        std::printf("  随机数生成失败\n");
        return 1;
    }
    std::memcpy(cfg.remoteInputAesKey, riKey.data(), 16);
    std::memset(cfg.remoteInputAesIv, 0, 16);
    std::memcpy(cfg.remoteInputAesIv, riKeyId.data(), 4);   // only the first 4 bytes, big-endian

    unsigned int keyIdHost = 0;
    keyIdHost = (static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[0])) << 24) |
                (static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[1])) << 16) |
                (static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[2])) << 8) |
                static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[3]));

    /* 0.7-D D5：HDR 开关最终生效判据 = 协商前的最终 videoFormats 里仍含 10-bit 档
       （主机不支持 HEVC/AV1 自动降级到 H.264 8-bit 时，这里同步为 false，不会要求主机切 HDR）。 */
    const bool hdrLaunch = (videoFormats & VIDEO_FORMAT_MASK_10BIT) != 0;
    const std::string launchPath = "/launch?uniqueid=" + uid + "&uuid=" + RandomHex(16) +
                                   "&appid=" + std::to_string(appId) +
                                   "&mode=" + std::to_string(width) + "x" + std::to_string(height) + "x" +
                                   std::to_string(fps) +
                                   "&additionalStates=1&sops=0" +
                                   "&rikey=" + HexEncode(riKey) +
                                   "&rikeyid=" + std::to_string(keyIdHost) +
                                   "&localAudioPlayMode=" + std::string(muteHost ? "0" : "1") +
                                   "&surroundAudioInfo=" +
                                   std::to_string(SURROUNDAUDIOINFO_FROM_AUDIO_CONFIGURATION(audioCfg)) +
                                   "&remoteControllersBitmap=0&gcmap=0&gcpersist=1" +
                                   LiGetLaunchUrlQueryParameters() +
                                   /* 0.11-G：显式带 clientname，主机会话名不再依赖配对证的旧登记名；
                                      下面 LAUNCHCLIENT 行把同一个值回报给主进程供 /bitrate 使用。 */
                                   "&clientname=" + UrlEncode(g_launchClientName) +
                                   /* 0.7-C C1：官方 display_device 路径参数（主机 nvhttp.cpp:241/277-280） */
                                   (g_useVdd ? "&useVdd=1" : "") +
                                   (g_displayId.empty() ? "" : ("&display_name=" + UrlEncode(g_displayId))) +
                                   /* 0.7-D D3 / 0.7-D-R E2：按真实值发 3（ensure_only_display，独占两档）
                                      或 4（ensure_secondary，扩展虚拟屏）；0/未指定就不带，沿用主机配置 */
                                   ((g_customScreenMode == 3 || g_customScreenMode == 4)
                                        ? ("&customScreenMode=" + std::to_string(g_customScreenMode)) : "") +
                                   /* 0.7-D D5：hdrMode=1/0 写 session.enable_hdr（主机 nvhttp.cpp:214），
                                      主机的 hdr_prep=automatic 再决定目标屏 HDR 开关并会话结束还原。
                                      hdrLaunch 取最终 videoFormats 的 10-bit 位：编码自动降级到 H.264 8-bit 时同步为 0。 */
                                   (hdrLaunch ? "&hdrMode=1" : "&hdrMode=0");
    std::printf("LAUNCH params useVdd=%d display_id=\"%s\" customScreenMode=%d hdrMode=%d mode=%dx%dx%d fps=%d\n",
                g_useVdd, g_displayId.c_str(), g_customScreenMode, hdrLaunch ? 1 : 0,
                width, height, fps, fps);
    std::printf("LAUNCHCLIENT clientname=%s\n", UrlEncode(g_launchClientName).c_str());
    std::fflush(stdout);

    auto launch = HttpGetTls(host, si.httpsPort, launchPath, id.CertPem(), id.KeyPem(), 120000);
    const std::string rtspUrl = XmlTag(launch.body, "sessionUrl0");
    if (!launch.Ok()) {
        std::printf("  /launch 失败: %s\n", ErrText(launch).c_str());
        return 1;
    }
    const std::string rtspNote = rtspUrl.empty() ? std::string() : ("，sessionUrl0=" + rtspUrl);
    std::printf("  /launch OK%s\n", rtspNote.c_str());
    if (rtspUrl.empty()) {
        const std::string statusMsg = XmlTag(launch.body, "status_message");
        const std::string note = statusMsg.empty() ? std::string() : ("：" + statusMsg);
        std::printf("  /launch 没有给出 RTSP 会话%s\n", note.c_str());
        if (launch.body.find("already running") != std::string::npos) {
            std::printf("  主机上还有应用没结束。加 --cancel 让主机释放，或到网页点 Stop。\n");
        }
        return 1;
    }

    SERVER_INFORMATION info;
    LiInitializeServerInformation(&info);
    info.address = host.c_str();
    info.serverInfoAppVersion = si.appVersion.c_str();
    info.serverInfoGfeVersion = si.gfeVersion.empty() ? nullptr : si.gfeVersion.c_str();
    info.rtspSessionUrl = rtspUrl.empty() ? nullptr : rtspUrl.c_str();
    info.serverCodecModeSupport = si.codecModes;

    CONNECTION_LISTENER_CALLBACKS cl;
    LiInitializeConnectionCallbacks(&cl);
    cl.stageStarting = OnStageStarting;
    cl.stageComplete = OnStageComplete;
    cl.stageFailed = OnStageFailed;
    cl.connectionStarted = OnConnectionStarted;
    cl.connectionTerminated = OnConnectionTerminated;
    cl.logMessage = OnLogMessage;
    cl.rumble = OnRumble;
    cl.rumbleTriggers = OnRumbleTriggers;
    cl.setMotionEventState = OnSetMotionEventState;
    cl.setControllerLED = OnSetControllerLED;
    cl.setAdaptiveTriggers = OnSetAdaptiveTriggers;
    std::printf("  手柄回传回调已注册: rumble/rumbleTriggers/setMotionEventState/setControllerLED/setAdaptiveTriggers\n");
    std::fflush(stdout);

    DECODER_RENDERER_CALLBACKS dr;
    LiInitializeVideoCallbacks(&dr);
    dr.setup = DrSetup;
    dr.start = DrStart;
    dr.stop = DrStop;
    dr.cleanup = DrCleanup;
    dr.submitDecodeUnit = DrSubmit;
    dr.capabilities = 0;

    AUDIO_RENDERER_CALLBACKS ar;
    LiInitializeAudioCallbacks(&ar);
    ar.init = ArInit;
    ar.start = ArStart;
    ar.stop = ArStop;
    ar.cleanup = ArCleanup;
    ar.decodeAndPlaySample = ArSample;
    // 0.4-B：能力位按实现声明（official 给 SUPPORTS_ARBITRARY_AUDIO_DURATION；legacy 恒 0）。
    ar.capabilities = sml::AudioCapabilities();
    std::printf("  音频实现     : %s（--audio-impl；capabilities=0x%x%s）\n",
                sml::AudioImplName(), ar.capabilities,
                (ar.capabilities & CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION)
                    ? "，含 SUPPORTS_ARBITRARY_AUDIO_DURATION" : "");
    std::fflush(stdout);

    std::printf("  发起 LiStartConnection ...\n");
    std::fflush(stdout);
    // Arm the decode queue before connecting: the first IDR must not be missed.
    {
        std::lock_guard<std::mutex> g(g_vmu);
        g_sawIdr = false;
        g_sps.clear();
        g_pps.clear();
        g_vq.clear();
    }
    g_videoOut = true;
    SessionSet(kSessConnecting, "LiStartConnection 之前");
    int err = LiStartConnection(&info, &cfg, &cl, &dr, &ar, nullptr, 0, nullptr, 0);
    if (err != 0) {
        g_videoOut = false;
        std::printf("\nLiStartConnection 失败: %d\n", err);
        {
            char why[96];
            std::snprintf(why, sizeof(why), "LiStartConnection 返回 %d", err);
            ReportNoSession(why);
        }
        LiStopConnection();
        return 1;
    }
    SessionSet(kSessEstablished, "LiStartConnection 返回 0");

    // T1：会话已建立。T1 之前卡住属于"在等主机"（例如那边还有应用没结束），
    // 走连接超时那条路；只有 T1 之后的卡住才算初始化问题。
    g_t1Ms.store((double)NowMs());
    std::printf("[init] T1 会话已建立（进程内 %.3fs）\n", g_t1Ms.load() / 1000.0);
    std::fflush(stdout);

    // Single presentation path: the picture is mounted into the host window. If it cannot be
    // mounted we stop instead of silently counting frames — no second mode exists.
    g_quit = false;
    bool ranWindow = VideoLoop(width, height, runSeconds, hostWindow, embed,
                       CodecIdFromFormat(g_negVideoFormat.load()),
                       (g_negVideoFormat.load() & VIDEO_FORMAT_MASK_10BIT) != 0);

    // 0.1.3-07：15 秒没就绪不再偷偷自动重试一次（0.2-04 会做用户可见的退避重连），超时即结束。
    if (ranWindow) {
        std::printf("SMLINIT result=ok init_ms=%lld\n", g_lastInitMs.load());
    } else {
        std::printf("SMLINIT result=failed detail=init_timeout stage=%d\n", g_initStage.load());
    }
    std::fflush(stdout);

    if (!ranWindow) {
        g_videoOut = false;
        std::printf("  画面初始化失败（阶段：%s），停止串流\n", InitStageName(g_initStage.load()));
        std::fflush(stdout);
    }
    {
        std::lock_guard<std::mutex> g(g_vmu);
        g_vq.clear();
    }
    g_videoOut = false;

    // 无论是否出过帧都必须停连接并 /cancel：超时分支以前在这之前 return，主机停在 BUSY，
    // 下一次 /launch 直接报「主机上还有应用没结束」。
    std::printf("\n停止连接 (LiStopConnection) ...\n");
    std::fflush(stdout);
    LiStopConnection();
    // Telling the host the stream is over, otherwise it stays BUSY and the next launch is refused.
    // 0.3-06l：会话已判断开时不打 /cancel——它重试 3 次 ×15 秒超时，网络死着就是 45 秒，
    // 自动重连会被生生拖过「≤10 秒恢复」的线。主机自己会按客户端消失释放应用。
    if (g_sessLost.load()) {
        std::printf("会话已判断开，跳过 /cancel（网络不可用，主机侧会自行释放）\n");
        std::fflush(stdout);
    } else if (g_noCancelOnExit) {
        // 0.11-F 卡7：--no-cancel-on-exit。主机 /cancel 是整机取消（不认 uniqueid），同主机还有别的
        // 会话时发它会把那一路一起踢掉。本会话只 teardown；/cancel 由主进程在这台主机计数归零后
        // 单独跑 `smcore --release` 发一次（任何路径都不在这里漏发）。
        std::printf("本会话收尾：不发 /cancel（--no-cancel-on-exit；同主机会话计数归零后由主进程统一发）\n");
        std::fflush(stdout);
    } else {
        std::printf("通知主机结束应用 (/cancel) ...\n");
        if (!QuitApp(host, si.httpsPort, uid, id, true, &auth)) {
            std::printf("  警告：主机没能释放应用，下一次 /launch 可能回 400。用 --cancel 再清一次\n");
        }
    }
    std::printf("已停止，共收到 %lld 帧\n", g_videoFrames.load());
    std::printf("冻结诊断汇总: >500ms 帧间隔 %lld 次，最大 %lld ms，队列丢弃 %lld 帧\n",
                g_gap500Count.load(), g_gapMaxMs.load(), g_unitsDropped.load());
    std::printf("IDR 重试汇总: 发出 %lld 次，重试后收到 IDR %lld 轮\n",
                g_idrRetrySent.load(), g_idrRetryOk.load());
    std::fflush(stdout);
    // Prove the host actually went back to FREE instead of assuming it.
    // 0.3-06l：会话已判断开时跳过这一步——此刻网络大概率是死的，8 秒超时会把
    // 「≤10 秒恢复」直接吃掉，收尾信息也不值这 8 秒。
    const std::string hostState = g_sessLost.load() ? std::string() : XmlTag(
        HttpGetPlain(host, 47989, "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16), 8000).body,
        "state");
    std::printf("主机状态: %s\n", hostState.empty() ? "(读不到)" : hostState.c_str());

    if (!ranWindow) return 21;  // 初始化超时/未出帧：main() 原样透传 21，主进程映射 init_timeout
    // 0.3-06l L1：会话被判断开（音视频双停 >3s）。用独立退出码交给主进程走自动重连，
    // 不许当成"正常结束"（0）静默掉——那正是 06k 里冻结后空转的根因。
    if (g_sessLost.load()) return 23;
    return g_videoFrames.load() > 0 ? 0 : 1;
}

// ------------------------------------------------------------------ main

// Reads the host's sunshine_state.json (optional, --state) and prints its paired certificates so
// the fingerprint of the stored entry can be compared with ours at a glance.
static bool CheckStateJson(const std::string& path, const std::string& certPem, Bytes* ourDigest) {
    FILE* f = std::fopen(path.c_str(), "rb");
    if (!f) {
        std::printf("  状态文件比对 : 读不到 %s\n", path.c_str());
        return false;
    }
    std::string text;
    char buf[4096];
    size_t n;
    while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) text.append(buf, n);
    std::fclose(f);

    bool any = false;
    size_t pos = 0;
    int idx = 0;
    while ((pos = text.find("\"cert\":", pos)) != std::string::npos) {
        size_t q = text.find('"', pos + 6);
        if (q == std::string::npos) break;
        std::string raw;
        for (size_t i = q + 1; i < text.size(); ++i) {
            if (text[i] == '\\' && i + 1 < text.size()) {
                const char e = text[i + 1];
                if (e == 'n') raw.push_back('\n');
                else if (e == 't') raw.push_back('\t');
                else if (e == 'r') raw.push_back('\r');
                else raw.push_back(e);
                ++i;
            } else if (text[i] == '"') {
                break;
            } else {
                raw.push_back(text[i]);
            }
        }
        pos = q + 1;
        if (raw.find("CERTIFICATE") == std::string::npos) continue;
        Bytes digest;
        if (!CertSha256(raw, &digest)) continue;
        ++idx;
        any = true;
        const bool same = ourDigest && digest == *ourDigest;
        std::printf("  状态文件比对 : 第 %d 条记录 %s  %s（存储 PEM %zu 字符，只是换行不同）\n", idx,
                    Fingerprint(digest).c_str(), same ? "== 我们的证书（一致）" : "!= 我们的证书（不一致）",
                    raw.size());
    }
    if (!any) std::printf("  状态文件比对 : 没找到证书记录\n");
    return any;
}

// Loads (or creates) this client's identity and prints the fingerprint block. Both the normal
// stream path and --cancel need it, and --cancel must work with no host window at all.
static bool LoadClientIdentity(const std::string& deviceName, std::string* uidOut, Identity* idOut) {
    const std::string dir = LocalAppDataDir();
    // The uniqueid must exist before the certificate: its common name embeds it, which is what
    // keeps this install distinguishable from every other SunMoonLink client on the host.
    const std::string uid = UniqueId(dir);
    std::string err;
    if (!idOut->LoadOrCreate(dir, "SunMoonLink-" + uid, &err)) {
        std::printf("客户端身份初始化失败: %s\n", err.c_str());
        return false;
    }
    Bytes certDigest;
    CertSha256(idOut->CertPem(), &certDigest);
    std::printf("  uniqueid     : %s\n", uid.c_str());
    std::printf("  设备名       : %s\n", deviceName.c_str());
    std::printf("  证书 CN      : %s\n", CommonNameOf(idOut->CertPem()).c_str());
    std::printf("  证书指纹     : %s（DER SHA-256，%d B）\n", Fingerprint(certDigest).c_str(),
                CertDerLength(idOut->CertPem()));
    std::printf("  身份文件     : %s\n\n", idOut->CertPath().c_str());
    *uidOut = uid;
    return true;
}

// T06 任务 4：把 --codec / --color 翻成视频格式掩码。
// moonlight-common 的 chooseVideoFormat() 只做"客户端支持哪些位、主机支持哪些位"的交集，
// 所以"指定编码"就是只把对应那一位交给它；auto 则给满候选，让它按主机 SDP 自己挑（AV1 > HEVC > H.264）。
static int BuildVideoFormatMask(const std::string& codec, int colorBits, bool wantHdr) {
    const bool want444 = (colorBits == 444);
    if (codec == "av1") {
        // AV1 的 4:4:4（High profile）在消费级编码器上基本不存在：RTX 4060 会报
        // "gpu doesn't support YUV444 encode"。与其让主机静默失败，客户端先降到 HEVC 4:4:4。
        if (want444) {
            std::printf("  [自动降级] --codec av1 --color 444：AV1 编码器不支持 4:4:4"
                        "（RTX 4060 会报 gpu doesn't support YUV444 encode），改用 HEVC %s\n",
                        wantHdr ? "4:4:4 10-bit" : "4:4:4");
            return wantHdr ? VIDEO_FORMAT_H265_REXT10_444 : VIDEO_FORMAT_H265_REXT8_444;
        }
        return wantHdr ? VIDEO_FORMAT_AV1_MAIN10 : VIDEO_FORMAT_AV1_MAIN8;
    }
    if (codec == "hevc") {
        if (want444) return wantHdr ? VIDEO_FORMAT_H265_REXT10_444 : VIDEO_FORMAT_H265_REXT8_444;
        return wantHdr ? VIDEO_FORMAT_H265_MAIN10 : VIDEO_FORMAT_H265;
    }
    if (codec == "h264") {
        // H.264 没有 10-bit 档（High 10 主机没有编码器，Sunshine 只出 h264_8bit/444），
        // 要 HDR 就只能换 HEVC。
        if (wantHdr) {
            std::printf("  [自动降级] --hdr on 需要 10-bit，H.264 没有这一档，改用 HEVC Main10\n");
            return want444 ? VIDEO_FORMAT_H265_REXT10_444 : VIDEO_FORMAT_H265_MAIN10;
        }
        return want444 ? VIDEO_FORMAT_H264_HIGH8_444 : VIDEO_FORMAT_H264;
    }
    if (codec == "auto") {
        if (want444) {
            return wantHdr ? (VIDEO_FORMAT_AV1_HIGH10_444 | VIDEO_FORMAT_H265_REXT10_444)
                           : (VIDEO_FORMAT_AV1_HIGH8_444 | VIDEO_FORMAT_H265_REXT8_444 |
                              VIDEO_FORMAT_H264_HIGH8_444);
        }
        return wantHdr ? (VIDEO_FORMAT_AV1_MAIN10 | VIDEO_FORMAT_H265_MAIN10)
                       : (VIDEO_FORMAT_AV1_MAIN8 | VIDEO_FORMAT_H265 | VIDEO_FORMAT_H264);
    }
    return 0;
}

// 0.2-04：Electron 主进程用管道 stdin 拉起 smcore（非 TTY）。失败时不能阻塞在 getchar 等 R，
// 否则失败的尝试会挂在交互提示上，主进程的自动重连/退出码分类全部失效。
// 控制台手动跑（TTY）保留「按 R 重试」；非 TTY 直接返回 false，调用方按失败退出码收尾。
static bool WaitRetryOrExit() {
    if (_isatty(_fileno(stdin))) {
        std::printf("按 R 重试，其他键退出：");
        std::fflush(stdout);
        int c = std::getchar();
        return c == 'r' || c == 'R';
    }
    std::printf("非交互模式（stdin 不是控制台）：不等待重试，直接退出，由主进程按退出码分类\n");
    std::fflush(stdout);
    return false;
}

int main(int argc, char** argv) {
    // 裁剪守护：由 EnterLock 拉起的独立小进程，父进程（真的 smcore）一消失就放开 ClipCursor。
    // 必须在这里拦，因为守护进程只有 pid 和矩形，没有 --host，走不到正常流程。
    if (argc >= 7 && !std::strcmp(argv[1], "--clip-guard")) {
        RECT r{};
        r.left = std::atoi(argv[3]);
        r.top = std::atoi(argv[4]);
        r.right = std::atoi(argv[5]);
        r.bottom = std::atoi(argv[6]);
        return sml::RunClipGuard((unsigned)std::strtoul(argv[2], nullptr, 10), r);
    }

    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCtrlHandler(CtrlHandler, TRUE);
    g_hashFrames = std::getenv("SML_HASH_FRAMES") != nullptr;

    std::string host;
    std::string pin = "1234";
    int width = 1920, height = 1080, fps = 60, bitrate = 20000;
    int appId = -1;
    const int secondsDefault = 0;   // 0 = 不限时。只有基准/测试才显式传 --seconds
    int seconds = secondsDefault;
    int pairWaitSec = 120;   // how long the PIN approval may take before we give up
    bool selftest = false;
    bool cancelMode = false;
    bool pairMode = false;   // --pair：只配对，不串流，给界面「添加设备」用
    bool genIdentity = false;  // --gen-identity：只确保本机有 client.crt，供双向配对拉取
    int connectTimeoutMs = 5000;   // --connect-timeout：配上前 TCP 探测的硬上限
    bool releaseMode = false;   // --release：只让主机放掉应用，不动配对记录
    std::string statePath;
    std::string logPath;
    std::string deviceName = DeviceName();
    int packetSize = 0;        // 0 = probe the path MTU
    bool mtuProbe = true;
    std::string replayPath;    // --replay <file>: offline Annex-B replay, no host needed
    int replayDrop = 0;        // 0.3-17 --replay-drop <N>：每 N 个 AU 丢 1 个（制造帧序号断档）
    std::string childOfHex;    // --child-of <hex>: host window to mount the picture into
    int slotX = 0, slotY = 0, slotW = 0, slotH = 0;
    bool haveSlot = false;
    bool bitrateAsVideo = false;  // --bitrate-video: 把 --bitrate 当视频码率，客户端反算控制值
    std::string codec = "auto";   // --codec auto|av1|hevc|h264
    bool wantHdr = false;         // --hdr on|off：开就只在 10-bit 档里挑
    int colorBits = 420;          // --color 420|444
    bool noAudio = false;         // --no-audio：第二路串流关音频，避免两份系统音频叠音
    std::string audioImpl = "official";  // 0.4-B --audio-impl official|legacy：音频实现，同一二进制内切换
    // 0.4-C：面板三项的真后端入参（默认值 = 0.3.1/0.4-B 行为：主机静音开、音量 100%、立体声）
    bool muteHost = true;         // --mute-host on|off：主机静音（on → localAudioPlayMode=0，主机切虚拟 sink 静音）
    int volumePercent = 100;      // --volume 0..100：本进程音频会话音量
    std::string audioChannels = "stereo";  // --audio-channels stereo|5.1|7.1
    bool audioProbe = false;      // --audio-probe：探测本机默认播放设备 2/6/8 声道打开能力后退出
    int initStress = 0;           // --init-stress N：循环建立/销毁会话，统计初始化耗时
    // 0.6.3-A3：释放鼠标 / 停流键位（设置页同一份字符串；不传时按旧写死值，老调用方行为不变）
    std::string keyReleaseExpr = "Ctrl + Alt + Enter";
    std::string keyStopExpr = "Ctrl + Alt + Shift + Q";

    for (int i = 1; i < argc; ++i) {
        const char* a = argv[i];
        auto next = [&]() -> std::string { return (i + 1 < argc) ? argv[++i] : std::string(); };
        if (!std::strcmp(a, "--host")) host = next();
        else if (!std::strcmp(a, "--pin")) pin = next();
        else if (!std::strcmp(a, "--width")) width = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--height")) height = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--fps")) fps = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--bitrate")) bitrate = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--bitrate-video")) bitrateAsVideo = true;
        else if (!std::strcmp(a, "--codec")) codec = next();
        else if (!std::strcmp(a, "--decoder-priority")) g_decoderPriority = next();
        else if (!std::strcmp(a, "--decoder-force")) g_decoderForce = next();
        else if (!std::strcmp(a, "--codec-order")) g_codecOrder = next();
        /* 0.5-B5：主机编码能力缓存兜底。--codec-caps-cache 是上次真实读到的 codecModes（16 进制，
           0/不传 = 没有缓存）；fp / age 只进日志，不参与判断。 */
        else if (!std::strcmp(a, "--codec-caps-cache")) {
            const std::string v = next();
            g_codecCapsCache = static_cast<int>(std::strtol(v.c_str(), nullptr, 16));
            if (g_codecCapsCache < 0) g_codecCapsCache = 0;
        }
        else if (!std::strcmp(a, "--codec-caps-fp")) g_codecCapsFp = next();
        else if (!std::strcmp(a, "--codec-caps-age")) g_codecCapsAge = std::atoll(next().c_str());
        /* 0.7-C C5：--follow-display 旧路径已移除（主进程已按 /displays is_primary=true current_mode 解好宽高/刷新率）。 */
        else if (!std::strcmp(a, "--follow-display")) {
            std::printf("--follow-display 已废弃：跟随被控端改由主进程读取主机 /displays（is_primary=true 屏的 current_mode）后按 --width/--height/--fps 传入\n");
            return 2;
        }
        else if (!std::strcmp(a, "--use-vdd")) g_useVdd = std::atoi(next().c_str()) ? 1 : 0;
        else if (!std::strcmp(a, "--display-id")) g_displayId = next();
        else if (!std::strcmp(a, "--custom-screen-mode")) {
            const int v = std::atoi(next().c_str());
            if (v != 3 && v != 4) {
                std::printf("--custom-screen-mode 只接受 3（ensure_only_display，独占两档）或 4（ensure_secondary，扩展虚拟屏）；不发这个参数 = 沿用主机配置\n");
                return 2;
            }
            g_customScreenMode = v;
        }
        else if (!std::strcmp(a, "--color")) colorBits = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--hdr")) wantHdr = (next() == "on");
        else if (!std::strcmp(a, "--no-audio")) noAudio = true;
        else if (!std::strcmp(a, "--audio-impl")) audioImpl = next();
        else if (!std::strcmp(a, "--mute-host")) {
            const std::string v = next();
            if (v == "on") muteHost = true;
            else if (v == "off") muteHost = false;
            else {
                std::printf("--mute-host 只接受 on|off（收到 \"%s\"）\n", v.c_str());
                return 2;
            }
        }
        else if (!std::strcmp(a, "--volume")) {
            volumePercent = std::atoi(next().c_str());
            if (volumePercent < 0) volumePercent = 0;
            if (volumePercent > 100) volumePercent = 100;
        }
        else if (!std::strcmp(a, "--audio-channels")) audioChannels = next();
        else if (!std::strcmp(a, "--audio-probe")) audioProbe = true;
        else if (!std::strcmp(a, "--key-release")) keyReleaseExpr = next();
        else if (!std::strcmp(a, "--key-stop")) keyStopExpr = next();
        else if (!std::strcmp(a, "--init-stress")) initStress = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--init-stall")) g_initStallMs.store(std::atoll(next().c_str()));
        else if (!std::strcmp(a, "--appid")) appId = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--seconds")) seconds = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--pair-timeout")) pairWaitSec = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--selftest")) selftest = true;
        else if (!std::strcmp(a, "--cancel")) cancelMode = true;
        else if (!std::strcmp(a, "--pair")) pairMode = true;
        else if (!std::strcmp(a, "--gen-identity")) genIdentity = true;
        else if (!std::strcmp(a, "--connect-timeout")) connectTimeoutMs = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--release")) releaseMode = true;   // 只放应用，不解除配对
        else if (!std::strcmp(a, "--no-cancel-on-exit")) g_noCancelOnExit = true;  // 0.11-F 卡7：收尾不发 /cancel（主进程按同主机计数统一发）
        else if (!std::strcmp(a, "--device-name")) deviceName = next();
        else if (!std::strcmp(a, "--state")) statePath = next();
        else if (!std::strcmp(a, "--log")) logPath = next();
        else if (!std::strcmp(a, "--packet-size")) packetSize = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--no-mtu-probe")) mtuProbe = false;
        else if (!std::strcmp(a, "--child-of")) childOfHex = next();
        else if (!std::strcmp(a, "--slot-rect")) {
            const std::string v = next();
            if (sscanf_s(v.c_str(), "%d,%d,%d,%d", &slotX, &slotY, &slotW, &slotH) == 4) {
                haveSlot = true;
            }
        }
        else if (!std::strcmp(a, "--replay")) replayPath = next();
        else if (!std::strcmp(a, "--replay-drop")) replayDrop = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--dump-back")) g_dumpBackDir = next();
        else if (!std::strcmp(a, "--help") || !std::strcmp(a, "-h") || !std::strcmp(a, "--help-all")) {
            const bool helpAll = !std::strcmp(a, "--help-all");
            std::printf("usage: smcore.exe --host <ip> [--pin 1234] [--width 1920] [--height 1080]\n"
                        "                 [--fps 60] [--bitrate 20000] [--bitrate-video] [--appid N] [--seconds 0]\n"
                        "                 [--pair-timeout 120] [--device-name NAME] [--state <sunshine_state.json>]\n"
                        "                 [--packet-size N] [--no-mtu-probe] [--child-of 0xHWND] [--slot-rect x,y,w,h]\n"
                        "                 [--selftest] [--cancel] [--release] [--no-cancel-on-exit] [--pair] [--gen-identity] [--connect-timeout 5000] [--replay file.264] [--replay-drop N] [--dump-back dir]\n"
                        "  --no-cancel-on-exit  本会话收尾只做自己的 teardown，不发 /cancel（Electron 主进程按同主机会话计数归零后再发）\n"
                        "  --gen-identity  只确保本机有 client.crt（有则退 0 打印路径，无则生成），输出 SMLIDENTITY result=ok path=...\n"
                        "  --pair  只做配对（不串流、不需要 --child-of）。结果用一行 SMLPAIR result=... 和退出码表达：\n"
                        "          0 成功，10 连不上（IP/端口不通），11 主机没响应，12 PIN 不对，13 主机有未完成的配对，14 其它\n"
                        "                 [--bitrate-video]\n"
                        "                 [--no-audio]  第二路串流用，关掉本路音频（否则两份系统音频叠音）\n"
                        "                 [--audio-impl official|legacy]  音频实现（默认 official：官方渲染器+libopus multistream；\n"
                        "                             legacy：0.3.x 自研实现，本版保留可回退；不需要重装）\n"
                        "                 [--mute-host on|off]  主机静音（默认 on：主机切虚拟 sink、扬声器静音；off：主机扬声器出声）\n"
                        "                 [--volume 0..100]     本进程音频会话音量（默认 100）\n"
                        "                 [--audio-channels stereo|5.1|7.1]  声道（默认 stereo）\n"
                        "                 [--audio-probe]       探测本机默认播放设备 2/6/8 声道打开能力后退出（打印 AUDIOCAP）\n"
                        "                 [--codec auto|av1|hevc|h264] [--codec-order av1,hevc,h264] [--color 420|444]\n"
                        "                 [--key-release <expr>] [--key-stop <expr>]  热键键位（默认 Ctrl + Alt + Enter / Ctrl + Alt + Shift + Q）\n"
                        "                 [--codec-caps-cache 0xNNNN]  主机不报 codecModes 时的兜底值（主进程按指纹存的）\n"
                        "                 [--use-vdd 1]  走官方 display_device 虚拟屏路径（/launch 追加 useVdd=1，按会话创建/销毁）\n"
                        "                 [--display-id <device_id>]  走官方 display_name=<device_id> 指定物理屏（来自 /displays）\n"
                        "                 [--custom-screen-mode 3|4]  官方 device_prep：3=ensure_only_display（独占两档；VDD 目标由主机映射 display_off）；4=ensure_secondary（扩展虚拟屏；VDD 目标由主机映射 vdd_as_secondary，显式物理主屏+VDD 副屏）\n"
                        "                 [--hdr on|off]  开 HDR 时请求 10-bit 编码并在 /launch 追加 hdrMode=1（关闭发 hdrMode=0；目标屏 HDR 由主机 hdr_prep=automatic 处理）\n"
                        "                 （跟随被控端由主进程按 /displays is_primary=true 屏的 current_mode 解析后传 --width/--height/--fps）\n"
                        "  --state 配对后拿主机的 sunshine_state.json 比对本机证书指纹\n"
                        "          目标就是本机时，本程序还会用它旁边的 local-auth.token 自动批准 PIN\n"
                        "  --packet-size 手动指定视频包大小（默认按路径 MTU 自动算，隧道上不能回退到 1392）\n"
                        "  --bitrate 码率，含义看下一个开关：默认是「整条流的总预算」（Sunshine 会扣掉\n"
                        "            FEC 20% + 音频 512 + 开销 500，20000 只剩 14988）\n"
                        "  --bitrate-video 把 --bitrate 当「视频码率」，客户端按 Sunshine 的扣减规则\n"
                        "            反算控制值（--bitrate 20000 → 发 26265 → 主机 Streaming bitrate 20000000）\n"
                        "  --child-of 画面挂进宿主窗口，这是唯一的呈现路径；槽位初值用 --slot-rect，\n"
                        "            之后由 stdin 的 rect x y w h 跟随。停流用 <当前键位>（默认 Ctrl+Alt+Shift+Q）\n"
                        "  --seconds 串流最长秒数，默认 0 = 不限时；基准/测试想限时才显式传\n"
                        "            之后由 stdin 的 rect x y w h 跟随。Q/Esc 直接退出并走 /cancel\n");
            if (helpAll) {
                // 调试/注入类开关只在这里列出；主 --help（含 -h）刻意不显示，避免普通用户误用。
                std::printf("\n"
                            "  --init-stall <ms>  【调试用】连接完成、初始化就绪前先睡指定毫秒，\n"
                            "                     人为触发 15 秒初始化超时；正常启动不要带。\n"
                            "  --init-stress N    【调试用】循环建立/销毁会话压测初始化耗时（与 --init-stall 不同）\n"
                            "  --dump-back <dir>  【调试用】每 60 帧把呈现帧存成 BMP 到指定目录\n"
                            "  --replay <file>    【调试用】离线回放 Annex-B 码流，不连主机\n"
                            "  --selftest         【调试用】AES/SHA 自检后退出\n");
            }
            return 0;
        }
    }

    // 0.6.3-A3：释放鼠标 / 停流键位。启动参数传了非法表达式时不静默接受：打 error 并保持默认键位
    // （stdin 热更新遇到非法表达式则保持原键位，见 IpcReader 的 hotkey 分支）。
    {
        std::string hkErr;
        if (!sml::SetHotkeyRelease(keyReleaseExpr, &hkErr)) {
            std::printf("  --key-release 解析失败（%s），保持默认 Ctrl + Alt + Enter\n", hkErr.c_str());
            std::fflush(stdout);
            sml::SetHotkeyRelease("Ctrl + Alt + Enter", nullptr);
        }
        if (!sml::SetHotkeyStop(keyStopExpr, &hkErr)) {
            std::printf("  --key-stop 解析失败（%s），保持默认 Ctrl + Alt + Shift + Q\n", hkErr.c_str());
            std::fflush(stdout);
            sml::SetHotkeyStop("Ctrl + Alt + Shift + Q", nullptr);
        }
        const sml::HotkeySlot relHk = sml::GetHotkeyRelease();
        const sml::HotkeySlot stopHk = sml::GetHotkeyStop();
        std::printf("  热键键位: 释放鼠标=%s | 停流=%s\n", relHk.text.c_str(), stopHk.text.c_str());
        std::fflush(stdout);
    }

    // 0.4-B：音频实现在进任何串流/重试循环之前定死（默认 official；legacy 本版保留可回退，
    // 切换只靠参数，不需要重装）。非 official/legacy 一律拒绝，不静默回落。
    if (audioImpl == "official") {
        sml::SetAudioImpl(sml::AudioImpl::Official);
    } else if (audioImpl == "legacy") {
        sml::SetAudioImpl(sml::AudioImpl::Legacy);
    } else {
        std::printf("--audio-impl 只接受 official|legacy（收到 \"%s\"）\n", audioImpl.c_str());
        return 2;
    }

    // 0.4-C：--audio-probe 只做本机默认播放设备的声道打开能力探测，不连主机、不进屋。
    if (audioProbe) {
        return sml::AudioProbe();
    }

    // 0.4-C：声道三档 → Limelight audioConfiguration（立体声/5.1/7.1）
    int panelAudioCfg = AUDIO_CONFIGURATION_STEREO;
    if (audioChannels == "stereo") panelAudioCfg = AUDIO_CONFIGURATION_STEREO;
    else if (audioChannels == "5.1") panelAudioCfg = AUDIO_CONFIGURATION_51_SURROUND;
    else if (audioChannels == "7.1") panelAudioCfg = AUDIO_CONFIGURATION_71_SURROUND;
    else {
        std::printf("--audio-channels 只接受 stereo|5.1|7.1（收到 \"%s\"）\n", audioChannels.c_str());
        return 2;
    }
    // 0.4-C：面板「音量」= 本进程音频会话音量；先记下目标值，AudioInit 打开设备后写入会话
    sml::SetAudioVolumePercent(volumePercent);
    std::printf("AUDIO panel: muteHost=%s localAudioPlayMode=%d volume=%d%% audioChannels=%s audioConfiguration=0x%x\n",
                muteHost ? "on" : "off", muteHost ? 0 : 1, volumePercent, audioChannels.c_str(), panelAudioCfg);
    std::fflush(stdout);

    // --gen-identity：应用启动时调一次，确保本机有客户端身份（client.crt）。
    // 有证书就直接退 0 并打印路径；没有就复用 Identity::LoadOrCreate 生成（不另写一套）。
    // 只服务于「双向配对」：对端通过 47984 的只读路由拉这张公钥证书。
    if (genIdentity) {
        const std::string dir = LocalAppDataDir();
        const std::string certPath = dir + "\\client.crt";
        std::error_code ec;
        if (std::filesystem::exists(certPath, ec)) {
            std::printf("SMLIDENTITY result=ok path=%s\n", certPath.c_str());
            return 0;
        }
        const std::string uid = UniqueId(dir);
        Identity identity;
        std::string err;
        if (!identity.LoadOrCreate(dir, "SunMoonLink-" + uid, &err)) {
            std::printf("SMLIDENTITY result=fail error=%s\n", err.c_str());
            return 1;
        }
        std::printf("SMLIDENTITY result=ok path=%s\n", identity.CertPath().c_str());
        return 0;
    }

    if (selftest) {
        // Offline check: AES-128-ECB round trip + SHA-256 of a known vector.
        Bytes plain(16, 0), enc, dec;
        unsigned char key[16] = {0};
        bool ok = Aes128EcbEncrypt(key, plain, &enc) && Aes128EcbDecrypt(key, enc, &dec) && dec == plain;
        const Bytes abc = {'a', 'b', 'c'};
        Bytes h;
        Sha256(abc, &h);
        std::printf("AES-128-ECB roundtrip: %s (enc=%zu B)\n", ok ? "OK" : "FAILED", enc.size());
        std::printf("SHA256(abc)          : %s\n", HexEncode(h).c_str());
        std::printf("期望                : BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD\n");
        return ok ? 0 : 1;
    }

    if (host.empty() && replayPath.empty()) {
        std::printf("缺少 --host\n");
        return 1;
    }

    // 0.3-10：目标就是本机时才读本机令牌；跨机一律没有（不读对方机器上的任何东西）。
    // 读失败不在这里退，它在真正要用的时候给出可读原因。
    const LocalAuth localAuth = ResolveLocalAuth(host, statePath);

    // --cancel / --selftest are host-only chores: no picture, no window. They must be decided
    // before the --child-of gate, otherwise releasing a stuck host needs an Electron window.
    if (releaseMode) {
        // --release：只让主机放掉正在跑的应用。/cancel 那条路会把本机从主机上解除配对，
        // 验收脚本只想清 BUSY 时用它，别用 --cancel。
        std::string uid;
        Identity identity;
        if (!LoadClientIdentity(deviceName, &uid, &identity)) return 1;
        ServerInfo si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
        if (si.xml.empty()) {
            std::printf("连不上 %s 的 HTTP API (47989)\n", host.c_str());
            return 1;
        }
        const std::string state = XmlTag(
            HttpGetPlain(host, 47989, "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16), 8000).body,
            "state");
        std::printf("释放前状态: %s\n", state.c_str());
        bool ok = QuitApp(host, si.httpsPort, uid, identity, true, &localAuth);
        std::printf("结果: %s\n", ok ? "主机已释放应用（配对保留）" : "主机返回失败（可能没有在跑的应用）");
        return ok ? 0 : 3;
    }

    if (cancelMode) {
        std::string uid;
        Identity identity;
        if (!LoadClientIdentity(deviceName, &uid, &identity)) return 1;
        ServerInfo si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
        if (si.xml.empty()) {
            std::printf("连不上 %s 的 HTTP API (47989)\n", host.c_str());
            return 1;
        }
        const std::string state = XmlTag(
            HttpGetPlain(host, 47989, "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16), 8000).body,
            "state");
        std::printf("清理前状态: %s\n", state.c_str());
        bool ok = QuitApp(host, si.httpsPort, uid, identity, true, &localAuth);
        std::printf("结果: %s\n", ok ? "主机已释放应用" : "主机返回失败（可能没有在跑的应用）");
        return ok ? 0 : 3;
    }

    // --pair：只配对、不串流。界面的「添加设备」走这条路，不自己实现协议。
    // 结论同时给两样东西：一行 SMLPAIR（好读）和退出码（好判断），缺一不可——
    // 只靠日志文本判断错误类型，改一个字就全乱。
    if (pairMode) {
        if (host.empty()) {
            std::printf("SMLPAIR result=pair_failed detail=no_host\n");
            return 14;
        }
        std::printf("配对模式 host=%s pin=%s 设备名=%s（连接检查 %d 秒，批准等待 %d 秒）\n",
                    host.c_str(), pin.c_str(), deviceName.c_str(), connectTimeoutMs / 1000, pairWaitSec);
        std::fflush(stdout);

        std::string pairUid;
        Identity pairIdentity;
        if (!LoadClientIdentity(deviceName, &pairUid, &pairIdentity)) {
            std::printf("SMLPAIR result=pair_failed detail=identity\n");
            return 14;
        }

        int probeErr = 0;
        const ProbeResult probe = TcpProbe(host, 47989, connectTimeoutMs, &probeErr);
        if (probe != ProbeResult::Ok) {
            if (probe == ProbeResult::BadAddress) {
                std::printf("  「%s」不是合法的 IPv4 地址\n", host.c_str());
                std::printf("SMLPAIR result=unreachable detail=bad_address\n");
                return 10;
            }
            if (probe == ProbeResult::Timeout) {
                // 5 秒连 TCP 都建不起来，对用户就是「连不上」：IP 写错、主机没开、
                // 或者被防火墙丢了。真正的「主机没响应」留给端口通了但不回话的情况。
                std::printf("  %d 秒内没建立 TCP 连接（主机不在线，或被防火墙直接丢弃）\n",
                            connectTimeoutMs / 1000);
                std::printf("SMLPAIR result=unreachable detail=connect_timeout\n");
                return 10;
            }
            std::printf("  连不上 %s:47989（%s，WSA=%d）\n", host.c_str(),
                        probe == ProbeResult::Refused ? "端口没开或主机拒绝" : "主机不可达", probeErr);
            std::printf("SMLPAIR result=unreachable detail=wsa_%d\n", probeErr);
            return 10;
        }
        std::printf("  连接检查 OK：%s:47989 可连\n", host.c_str());

        ServerInfo si = FetchServerInfo(host, pairUid, pairIdentity.CertPem(), pairIdentity.KeyPem());
        if (si.xml.empty()) {
            std::printf("  端口通，但 serverinfo 没有应答\n");
            std::printf("SMLPAIR result=no_response detail=serverinfo_empty\n");
            return 11;
        }
        std::printf("  主机 %s（appversion=%s）\n", si.hostName.c_str(), si.appVersion.c_str());
        if (si.paired) {
            std::printf("  主机已经认得这台设备，不需要再配对\n");
            std::printf("SMLPAIR result=already_paired\n");
            return 0;
        }
        if (localAuth.local) {
            if (localAuth.enabled()) std::printf("  本机配对：PIN 走 /api/pin + 本机令牌（%s）\n", localAuth.tokenPath.c_str());
            else std::printf("  本机配对：%s（需要在主机侧点允许）\n", localAuth.error.c_str());
            std::fflush(stdout);
        }

        std::string serverCert;
        const PairOutcome outcome = PairWithPin(host, si.httpsPort, pairUid, pairIdentity,
                                                deviceName, pin, pairWaitSec * 1000, localAuth, &serverCert);
        switch (outcome) {
            case PairOutcome::Paired:
                std::printf("SMLPAIR result=ok\n");
                return 0;
            case PairOutcome::PinWrong:
                std::printf("SMLPAIR result=pin_wrong\n");
                return 12;
            case PairOutcome::AlreadyInProgress:
                std::printf("SMLPAIR result=pairing_busy\n");
                return 13;
            case PairOutcome::NoResponse:
                std::printf("SMLPAIR result=no_response detail=pair_timeout\n");
                return 11;
            default:
                std::printf("SMLPAIR result=pair_failed\n");
                return 14;
        }
    }

    // The picture has exactly one home: a slot inside a host window (Electron). No fallback.
    HWND hostWindow = nullptr;
    if (!childOfHex.empty()) {
        hostWindow = (HWND)(uintptr_t)strtoull(childOfHex.c_str(), nullptr, 16);
        if (!IsWindow(hostWindow)) {
            std::printf("--child-of 0x%llX 不是一个有效窗口\n",
                        (unsigned long long)(uintptr_t)hostWindow);
            return 1;
        }
    }
    if (!hostWindow && initStress == 0) {
        std::printf("缺少 --child-of：画面只能挂进宿主窗口，没有独立窗口模式\n");
        std::printf("（--init-stress 例外：它自己建宿主窗口）\n");
        return 1;
    }
    sml::EmbedHost embed;
    if (haveSlot) {
        embed.SetSlot(slotX, slotY, slotW, slotH);
    } else {
        std::printf("提示：没有 --slot-rect，等 stdin 发 rect x y w h\n");
    }
    std::thread ipc(IpcReader, &embed);
    ipc.detach();
    if (!g_fgWatchStarted.exchange(true)) {
        std::thread fgWatch(ForegroundWatchLoop);
        fgWatch.detach();
    }

    // Optional: write our own log to a file. Needed when the launcher cannot redirect stdout
    // (a console-attached run that must still receive a real Ctrl+C).
    if (!logPath.empty()) {
        FILE* lf = std::freopen(logPath.c_str(), "w", stdout);
        if (!lf) {
            std::fprintf(stderr, "打不开日志文件 %s\n", logPath.c_str());
        }
    }
    // sml::LOGI/LOGE (EmbedHost geometry, T04 renderer) go to this same stream so a mount problem
    // shows up in the log the launcher already captures.
    sml::LogOpenConsole();
    // Offline replay: no host, no moonlight. Feeds a raw Annex-B file through the same queue and
    // window/decode path, so an in-stream SPS/PPS change (resolution switch) can be exercised on a
    // host that always re-encodes at the negotiated size.
    if (!replayPath.empty()) {
        std::printf("smcore replay  %s  %dx%d@%d\n", replayPath.c_str(), width, height, fps);
        /* 0.3-36：回放不连主机，会话维度对它不适用。标记出来，免得事后把它当成「连不上主机」。 */
        g_replayMode.store(true);
        g_videoOut = true;
        std::thread feeder([&] { ReplayFile(replayPath, fps, replayDrop); });
        const bool r = VideoLoop(width, height, seconds, hostWindow, &embed);
        g_quit = true;
        feeder.join();
        std::printf("replay 结束: 收到 %lld 帧 / 显示 %lld / 解码错误 %lld / 重建 %lld 次 / 跳过 %lld 次\n",
                    g_videoFrames.load(), g_framesPresented.load(), g_decodeErrs.load(),
                    g_paramsRebuilds.load(), g_paramsSkipRebuilds.load());
        // 0.3-24：回放路径也按同一口径带出退出码——初始化超时=21，别让离线用例和真机用例说法不一致。
        return r ? 0 : (g_initTimeout.load() ? 21 : 1);
    }

    const BitratePlan bplan = PlanBitrate(bitrate, bitrateAsVideo);
    g_bitrate = bitrate;
    g_videoCapKbps = bplan.videoKbps;

    // 0.11-G：参数解析完毕后的最终设备名就是本次 /launch 实际发出的 clientname。
    g_launchClientName = deviceName;

    const int videoFormats = BuildVideoFormatMask(codec, colorBits, wantHdr);
    if (!videoFormats) {
        std::printf("  --codec 只认 auto|av1|hevc|h264，收到 \"%s\"\n", codec.c_str());
        return 1;
    }
    /* 0.3-06y：--codec 显式给了单一家族 → 单一档。StartStream 里「主机 codecModes 没报这个家族」
       0.5-B4 起不再一律报错终止，而是按 av1 → hevc → h264 固定链预检退一档并提示一次；
       只有整条链都没有可用家族时才退出码 24（主机起手固定报 SCM_H264，实际不可达）。
       auto / --codec-order 保持原行为：顺序轴自己决定先试谁、退到谁。 */
    g_codecExplicit = (codec == "av1" || codec == "hevc" || codec == "h264");
    if (g_codecExplicit) g_codecName = codec;
    if (g_codecExplicit && !g_codecOrder.empty()) {
        std::printf("  --codec %s 与 --codec-order 同时给了：按单一编码（预检后落一档）处理，忽略顺序轴\n"
                    "  （客户端应当二选一：单一格式带 --codec，自动才带 --codec-order）\n",
                    codec.c_str());
        g_codecOrder.clear();
    }
    /* 0.3-40：--codec-order 的取值只在启动时校验一次；认不认得出先挑谁在 StartStream 里按
       主机 codecModes 做。名字写错就明确报错退出，不猜也不静默当 auto。 */
    if (!g_codecOrder.empty()) {
        const std::vector<std::string> cands = SplitDecoderList(g_codecOrder);
        if (cands.empty()) {
            std::printf("  --codec-order 是空的，去掉这个参数或写 av1,hevc,h264\n");
            return 1;
        }
        for (const auto& c : cands) {
            if (c != "av1" && c != "hevc" && c != "h264") {
                std::printf("  --codec-order 只认 av1|hevc|h264，收到 \"%s\"\n", c.c_str());
                return 1;
            }
        }
        std::printf("  格式顺序     : %s（先试谁；主机不支持就退下一个并写 CODEC 行）\n",
                    g_codecOrder.c_str());
    }

    std::printf("smcore T05-B  host=%s pin=%s  %dx%d@%d %d kbps H.264\n", host.c_str(), pin.c_str(),
                width, height, fps, bitrate);
    std::printf("  码率口径     : %s\n", bitrateAsVideo ? "视频码率（客户端反算控制值）"
                                                       : "总带宽预算（Moonlight 口径）");
    std::printf("  发往主机的值 : x-ml-video.configuredBitrateKbps=%d（ANNOUNCE 里那几行 "
                "16000 是 moonlight 自己按 0.8 倍预留 FEC 余量写的，Sunshine 不读）\n", bplan.controlKbps);
    std::printf("  主机侧预期   : 视频 %d%%，-音频 %d，-开销 %d -> 上限 %d kbps\n",
                100 - kSunFecPercent, kSunAudioKbps, kSunOverheadKbps, bplan.videoKbps);
    std::fflush(stdout);

    std::string uid;
    Identity identity;
    if (!LoadClientIdentity(deviceName, &uid, &identity)) return 1;
    Bytes certDigest;
    CertSha256(identity.CertPem(), &certDigest);

    // --init-stress N：不依赖界面，自己建一个宿主窗口，循环"连一次 → 等就绪 → 拆掉"。
    // 只统计初始化（T2→就绪）耗时；超过 2 秒的那次由 VideoLoop 自动存现场文件。
    if (initStress > 0) {
        g_stressMode = true;
        HWND stressHost = CreateStressWindow();
        if (!stressHost) {
            std::printf("init-stress: 建宿主窗口失败\n");
            return 1;
        }
        ServerInfo ssi = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
        if (ssi.xml.empty()) {
            std::printf("init-stress: 连不上 %s 的 HTTP API (47989)\n", host.c_str());
            return 1;
        }
        if (!ssi.paired) {
            std::printf("init-stress: 主机没登记这把证书，先跑一次 --pair\n");
            return 1;
        }
        const int perRun = seconds > 0 ? seconds : 2;
        sml::EmbedHost sembed;
        sembed.SetSlot(0, 0, width, height);
        std::vector<long long> okMs;
        int toN = 0, failN = 0;
        bool initTimeout = false;   // 0.1.3-07：stress 模式也要把超时以 21 退出码带出
        bool sessLostRc = false;    // 0.3-06l：会话已判断开（23）同样必须带出，不能被 stress 汇总吞成 0
        std::printf("\n===== init-stress：共 %d 次，每次串流 %d 秒 =====\n", initStress, perRun);
        std::fflush(stdout);
        for (int i = 1; i <= initStress; ++i) {
            g_videoFrames.store(0);
            g_videoBytes.store(0);
            g_framesDecoded.store(0);
            g_framesPresented.store(0);
            g_framesOccluded.store(0);
            g_framesNotShown.store(0);
            g_visible.store(1);
            g_lastFrameMs.store(-1);
            g_prevFrameMs.store(-1);
            g_gap500Count.store(0);
            g_gapMaxMs.store(0);
            g_lastIdrMs.store(-1);
            g_idrRetrySent.store(0);
            g_idrRetryOk.store(0);
            g_lastInitMs.store(-1);
            g_lastInitResult.store(0);
            g_readyMs.store(-1.0);
            g_t2Ms.store(-1.0);
            g_initStage.store(kInitNone);
            g_initTimeout.store(false);
            g_quit.store(false);
            {
                std::lock_guard<std::mutex> g(g_vmu);
                g_vq.clear();
                g_sawIdr = false;
            }
            int streamRc = StartStream(ssi, host, uid, identity, appId, width, height, fps, videoFormats,
                        bplan.controlKbps, perRun, localAuth, stressHost, &sembed, packetSize,
                        mtuProbe, noAudio, muteHost, panelAudioCfg);
            if (streamRc == 21) initTimeout = true;
            // 0.3-06l：会话被判断开也是硬结果，不能被 stress 循环吞成 0（那等于又回到"冻结后空转"）。
            if (streamRc == 23) sessLostRc = true;
            const int res = g_lastInitResult.load();
            const long long ms = g_lastInitMs.load();
            if (res == 1) {
                okMs.push_back(ms);
                std::printf("[stress] #%d 就绪 %lld ms\n", i, ms);
            } else if (res == 2) {
                ++toN;
                std::printf("[stress] #%d 超时：15 秒未就绪\n", i);
            } else {
                ++failN;
                std::printf("[stress] #%d 失败：阶段 %s\n", i, InitStageName(g_initStage.load()));
            }
            std::fflush(stdout);
            Sleep(300);
        }
        std::sort(okMs.begin(), okMs.end());
        const long long slowest = okMs.empty() ? -1 : okMs.back();
        const long long median = okMs.empty() ? -1 : okMs[okMs.size() / 2];
        std::printf("\n===== init-stress 汇总 =====\n");
        std::printf("共 %d 次、成功 %zu、超时 %d、失败 %d、最慢 %lld ms、中位数 %lld ms\n",
                    initStress, okMs.size(), toN, failN, slowest, median);
        std::fflush(stdout);
        if (sessLostRc) return 23;
        if (initTimeout) return 21;
        return 0;
    }


    for (int attempt = 1;; ++attempt) {
        std::printf("=== 第 %d 次尝试 ===\n", attempt);
        // 0.3-06l V6b-3 A2：串流入口的首发明文请求最多 5 次（首发 + 4 次内部重发，每次失败等 1000 ms），
        // 只重试瞬时类失败；5 次都失败仍是空 ServerInfo -> no_session -> 退出码 3。
        // 不包 /launch、LiStartConnection()、解码阶段；HTTPS 配对复核的 2 次语义没动。
        ServerInfo si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem(), 5);
        if (si.xml.empty()) {
            std::printf("连不上 %s 的 HTTP API (47989)，检查网络与端口\n", host.c_str());
            /* 0.3-36：主机不可达 = 会话根本没建，归 no_session，别让它落成一句「失败」。 */
            ReportNoSession("连不上主机的 HTTP API（会话未建立）");
        } else {
            std::printf("  主机         : %s (appversion=%s, GfeVersion=%s, codecModes=0x%x)\n",
                        si.hostName.c_str(), si.appVersion.c_str(), si.gfeVersion.c_str(), si.codecModes);
            std::printf("  已配对       : %s\n", si.paired ? "是" : "否");

            if (!si.paired) {
                if (localAuth.enabled()) {
                    std::printf("未配对：本机配对，PIN 走 /api/pin + 本机令牌（不用开浏览器），设备名 %s\n",
                                deviceName.c_str());
                    std::printf("（主机最多等 %d 秒）\n\n", pairWaitSec);
                } else {
                    std::printf("需要配对。请在主机上批准（程序最多等 %d 秒，不会静默卡住）：\n",
                                pairWaitSec);
                    if (localAuth.local && !localAuth.error.empty()) {
                        std::printf("  本机令牌不可用：%s\n", localAuth.error.c_str());
                    }
                    std::printf("  1) 在主机 App 的面板里点 PIN（或用主机管理 API POST /api/pin）\n");
                    std::printf("  2) 选中设备名 %s，输入 PIN %s，设备名一栏也填 %s，点发送\n",
                                deviceName.c_str(), pin.c_str(), deviceName.c_str());
                    std::printf("（不填设备名的话主机会记成随手写的名字，比如 \"1\"）\n\n");
                }
                std::fflush(stdout);

                std::string serverCert;
                PairOutcome outcome = PairWithPin(host, si.httpsPort, uid, identity, deviceName,
                                                  pin, pairWaitSec * 1000, localAuth, &serverCert);
                if (outcome == PairOutcome::AlreadyInProgress) {
                    std::printf("\n提示：主机上还挂着上一次没做完的配对请求，最长 5 分钟才会自动过期。\n"
                                "      等它过期，或者在本机用管理 API 取消那条请求，然后按 R。\n");
                }
                if (outcome != PairOutcome::Paired) {
                    std::printf("\n配对未完成（详细原因见上面的第 N 步）。");
                    if (WaitRetryOrExit()) { std::printf("\n"); continue; }
                    std::printf("\n");
                    LiStopConnection();
                    return 2;
                }

                // Self-check 1: the certificate we handed over must be the file that stays behind.
                std::string onDisk;
                bool sameFile = false;
                if (FILE* f = std::fopen(identity.CertPath().c_str(), "rb")) {
                    char buf[4096];
                    size_t n;
                    while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) onDisk.append(buf, n);
                    std::fclose(f);
                    sameFile = NormalizePem(onDisk) == NormalizePem(identity.CertPem());
                }
                std::printf("\n配对完成（第 5 步 HTTP 200 + /serverinfo 复核 PairStatus=1，两项都过）。\n");
                std::printf("  证书指纹     : %s（DER SHA-256，%d B）\n", Fingerprint(certDigest).c_str(),
                            CertDerLength(identity.CertPem()));
                std::printf("  落盘一致性   : %s（%s）\n",
                            sameFile ? "一致" : "不一致！", identity.CertPath().c_str());

                // Self-check 2: what the host actually lists for us (name + uuid it generated).
                if (localAuth.enabled()) {
                    auto list = LocalApiCall(localAuth, "/api/clients/list");
                    if (list.Ok()) {
                        const size_t p = list.body.find("\"name\":\"" + deviceName + "\"");
                        if (p != std::string::npos) {
                            const size_t uk = list.body.find("\"uuid\":\"", p);
                            std::string uuid;
                            if (uk != std::string::npos) {
                                const size_t vs = uk + 8;
                                const size_t ve = list.body.find('"', vs);
                                if (ve != std::string::npos) uuid = list.body.substr(vs, ve - vs);
                            }
                            std::printf("  主机登记记录 : %s（uuid=%s）\n", deviceName.c_str(),
                                        uuid.c_str());
                        } else {
                            std::printf("  主机登记记录 : 列表里找不到 %s（异常）\n", deviceName.c_str());
                        }
                    }
                }

                // Self-check 3: compare with the host's own state file, when a copy is available.
                if (!statePath.empty()) CheckStateJson(statePath, identity.CertPem(), &certDigest);

                si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
                std::printf("  配对后复核   : PairStatus=%s（1 表示主机认得这把证书）\n\n",
                            si.paired ? "1" : "0（异常）");
                if (!si.paired) {
                    std::printf("主机没登记这把证书，先别继续。");
                    if (WaitRetryOrExit()) { std::printf("\n"); continue; }
                    std::printf("\n");
                    LiStopConnection();
                    return 2;
                }
            }

            if (!si.appVersion.empty()) {
                int streamRc = StartStream(si, host, uid, identity, appId, width, height, fps, videoFormats,
                                bplan.controlKbps, seconds, localAuth, hostWindow, &embed, packetSize,
                                mtuProbe, noAudio, muteHost, panelAudioCfg);
                if (streamRc == 0) return 0;
                if (streamRc == 21) return 21;  // 初始化超时：别落进下面的交互式重试提示
                if (streamRc == 23) return 23;  // 0.3-06l：会话已判断开，交给主进程自动重连，别走"失败"分支
                if (streamRc == 24) return 24;  // 0.5-B4：显式编码整条退档链都没有可用家族（保留但实际不可达）
            } else {
                std::printf("  serverinfo 里没有 appversion，无法协商协议版本\n");
            }
        }

        std::printf("\n失败。");
        if (WaitRetryOrExit()) { std::printf("\n"); continue; }
        std::printf("\n");
        LiStopConnection();
        return 3;
    }
}

