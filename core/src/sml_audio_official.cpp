// 0.4-B：官方音频实现驱动层。
// 结构对齐 moonlight-qt app/streaming/audio/audio.cpp 的 arInit / arDecodeAndPlaySample：
//   - 渲染器原样搬入 core/third_party/moonlight-qt-audio/（SdlAudioRenderer，只改了命名空间）
//   - 解码用 libopus 原生 multistream（含以 NULL 数据做 PLC），不再经 FFmpeg 的 libopus 封装
//   - 缓冲/丢帧阈值/SDL 队列判定全部留在搬入的 sdlaud.cpp 里，本文件一个字不改它们
// 只额外加了取证仪器（SML_AUDIO_DUMP / SML_AUDIO_TRACE，以及仅私有诊断构建可用的
// SML_AUDIO_PENDING_TEST 待播堆积注入）；不开环境变量时全部惰性零开销。

#include "sml_audio_official.h"
#include "sml_audio.h"

// 相对路径是必须的：Windows 文件系统大小写不敏感，SDL2 的 include 目录里也有 SDL.h，
// 写 "sdl.h" 会先命中 SDL.h 而不是搬入的渲染器头文件。
#include "../third_party/moonlight-qt-audio/sdl.h"

#include <Limelight.h>
#include <SDL.h>
#include <opus.h>
#include <opus_multistream.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>

namespace sml {
namespace official {
namespace {

namespace renderer_ns = sml_official;

long long NowMs() {
    static const auto t0 = std::chrono::steady_clock::now();
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now() - t0).count();
}

bool g_sdlLogInstalled = false;

void SDLLogToStdout(void* /*userdata*/, int /*category*/, SDL_LogPriority priority, const char* message) {
    const char* lvl = "INFO";
    switch (priority) {
        case SDL_LOG_PRIORITY_VERBOSE: lvl = "VERBOSE"; break;
        case SDL_LOG_PRIORITY_DEBUG:   lvl = "DEBUG";   break;
        case SDL_LOG_PRIORITY_INFO:    lvl = "INFO";    break;
        case SDL_LOG_PRIORITY_WARN:    lvl = "WARN";    break;
        case SDL_LOG_PRIORITY_ERROR:   lvl = "ERROR";   break;
        case SDL_LOG_PRIORITY_CRITICAL:lvl = "CRIT";    break;
        default: break;
    }
    std::printf("SDL[%s] %s\n", lvl, message);
    std::fflush(stdout);
}

// ---- 会话状态（AudioInit 建、解码线程用、AudioCleanup 收；cleanup 在库 join 线程之后）----
std::atomic<bool> g_active{false};
renderer_ns::IAudioRenderer* g_renderer = nullptr;
OpusMSDecoder* g_decoder = nullptr;
OPUS_MULTISTREAM_CONFIGURATION g_origCfg{};
OPUS_MULTISTREAM_CONFIGURATION g_activeCfg{};
int g_audioConfiguration = 0;
long long g_audioStartMs = 0;
long long g_sampleCount = 0;   // 对应官方 m_AudioSampleCount
Uint32 g_dropEndTicks = 0;     // 对应官方 m_DropAudioEndTime

std::atomic<long long> g_firstPktMs{-1};
std::atomic<long long> g_firstPlayMs{-1};
std::atomic<long long> g_lastPktMs{0};

// ---- 取证仪器 ----
FILE* g_dumpF = nullptr;       // SML_AUDIO_DUMP：写进 SDL 队列的 PCM 原样（float32 交织）
FILE* g_traceF = nullptr;      // SML_AUDIO_TRACE：逐帧到达/提交时间与 dump 偏移
long long g_dumpBytes = 0;
long long g_frameIdx = 0;

// 私有诊断构建的待播堆积注入（SML_AUDIO_PENDING_TEST=atMs:durMs）
bool g_pendTest = false;
long long g_pendTestAtMs = -1;
long long g_pendTestDurMs = 0;
bool g_pendTestFired = false;
int g_pendPeak = -1;
bool g_pendDropping = false;
long long g_pendDropFirstMs = -1;
long long g_pendRecoverMs = -1;

// 累计计数（整场会话）
long long g_totPktCalls = 0;    // len>0 回调次数
long long g_totPlcCalls = 0;    // len<=0（PLC）回调次数
long long g_totDecOk = 0;
long long g_totDecFail = 0;
long long g_totPendDrops = 0;   // 因 LiGetPendingAudioDuration() > 30 未入 SDL 队列的帧
long long g_totDropWin = 0;     // 落在重开丢帧窗内的回调数
long long g_totStall = 0;       // 渲染器 submit 失败/重建失败的次数
long long g_totReinit = 0;      // 设备/渲染器重建成功次数
long long g_totSinkSkip = 0;    // 0.11-E 卡6：本机静音期间解出帧但不入 SDL 队列（不出声）的次数
long long g_winSinkSkip = 0;
int g_totPendPeak = -1;

// 10 s 统计窗
long long g_winStartMs = 0;
long long g_winPktCalls = 0, g_winPlcCalls = 0, g_winDecOk = 0, g_winDecFail = 0;
long long g_winPendDrops = 0, g_winDropWin = 0, g_winStall = 0, g_winReinit = 0;
int g_winPendPeak = -1;
long long g_winInjLast = 0;
long long g_stPktLast = 0, g_stLostLast = 0, g_stLostBlkLast = 0;

const char* BuildTag() { return sml::legacy::DiagBuildTag(); }
const char* PrivateTag() { return sml::legacy::DiagIsPrivate() ? "on" : "off"; }

void ResetWindowState(long long now) {
    g_winStartMs = now;
    g_winPktCalls = g_winPlcCalls = g_winDecOk = g_winDecFail = 0;
    g_winPendDrops = g_winDropWin = g_winStall = g_winReinit = g_winSinkSkip = 0;
    g_winPendPeak = -1;
    g_winInjLast = sml::legacy::DiagInjectedTotal();
    RTP_AUDIO_STATS st;
    std::memset(&st, 0, sizeof(st));
    LiGetRTPAudioStats(&st);
    g_stPktLast = (long long)st.packetCountAudio;
    g_stLostLast = (long long)st.packetCountFecRecovered;
    g_stLostBlkLast = (long long)st.packetCountFecFailed;
}

void PrintWindow(const char* label, long long now) {
    RTP_AUDIO_STATS st;
    std::memset(&st, 0, sizeof(st));
    LiGetRTPAudioStats(&st);
    const long long pkt = (long long)st.packetCountAudio - g_stPktLast;
    const long long lost = (long long)st.packetCountFecRecovered - g_stLostLast;
    const long long lostblk = (long long)st.packetCountFecFailed - g_stLostBlkLast;
    const long long inj = sml::legacy::DiagInjectedTotal() - g_winInjLast;
    g_stPktLast = (long long)st.packetCountAudio;
    g_stLostLast = (long long)st.packetCountFecRecovered;
    g_stLostBlkLast = (long long)st.packetCountFecFailed;
    g_winInjLast = sml::legacy::DiagInjectedTotal();
    const int curPend = LiGetPendingAudioDuration();
    std::printf("ASTAT-O %s win=%lld recv=%lld pkt=%lld lost=%lld lostblk=%lld inj=%lld plc=%lld dec=%lld decfail=%lld penddrop=%lld dropwin=%lld stall=%lld reinit=%lld pendmax=%d pend=%d sink=%s sinkskip=%lld build=%s private=%s impl=official\n",
                label, now - g_winStartMs, g_winPktCalls, pkt, lost, lostblk, inj,
                g_winPlcCalls, g_winDecOk, g_winDecFail, g_winPendDrops, g_winDropWin,
                g_winStall, g_winReinit, g_winPendPeak, curPend,
                sml::AudioSinkEnabled() ? "on" : "off", g_winSinkSkip, BuildTag(), PrivateTag());
    std::fflush(stdout);
}

// 官方 initializeAudioRenderer()：建 SDL 渲染器（prepareForPlayback）→ 通道映射（默认空操作）
// → 建 libopus multistream 解码器。返回 false 表示这次没建起来。
bool InitializeAudioRenderer() {
    g_renderer = new renderer_ns::SdlAudioRenderer();
    if (!g_renderer->prepareForPlayback(&g_origCfg)) {
        delete g_renderer;
        g_renderer = nullptr;
        return false;
    }

    g_activeCfg = g_origCfg;
    g_renderer->remapChannels(&g_activeCfg);

    int error = 0;
    g_decoder = opus_multistream_decoder_create(g_activeCfg.sampleRate,
                                                g_activeCfg.channelCount,
                                                g_activeCfg.streams,
                                                g_activeCfg.coupledStreams,
                                                g_activeCfg.mapping,
                                                &error);
    if (g_decoder == nullptr) {
        std::printf("SDL[ERROR] Failed to create decoder: %d\n", error);
        delete g_renderer;
        g_renderer = nullptr;
        return false;
    }

    std::printf("SDL[INFO] Audio stream has %d channels\n", g_activeCfg.channelCount);
    std::fflush(stdout);
    return true;
}

void CloseInstrumentFiles() {
    if (g_dumpF) { std::fclose(g_dumpF); g_dumpF = nullptr; }
    if (g_traceF) { std::fclose(g_traceF); g_traceF = nullptr; }
}

}  // namespace

void AudioPrintStatsIfDue() {
    if (!g_active.load()) return;
    const long long now = NowMs();
    if (now - g_winStartMs < 10000) return;
    PrintWindow("win", now);
    ResetWindowState(now);
}

int AudioInit(int audioConfiguration, const OPUS_MULTISTREAM_CONFIGURATION* opusConfig) {
    if (audioConfiguration == 0) {
        std::printf("AUDIO official: audioConfiguration=0，不初始化渲染器\n");
        return 0;
    }
    if (!opusConfig) {
        std::printf("AUDIO official init failed: opusConfig 为空\n");
        return -1;
    }
    AudioCleanup();

    if (!g_sdlLogInstalled) {
        SDL_LogSetOutputFunction(SDLLogToStdout, nullptr);
        g_sdlLogInstalled = true;
    }

    std::memcpy(&g_origCfg, opusConfig, sizeof(*opusConfig));
    std::memset(&g_activeCfg, 0, sizeof(g_activeCfg));
    g_audioConfiguration = audioConfiguration;
    g_audioStartMs = NowMs();
    g_sampleCount = 0;
    g_dropEndTicks = 0;
    g_firstPktMs.store(-1);
    g_firstPlayMs.store(-1);
    g_lastPktMs.store(0);
    g_dumpBytes = 0;
    g_frameIdx = 0;
    g_totPktCalls = g_totPlcCalls = g_totDecOk = g_totDecFail = 0;
    g_totPendDrops = g_totDropWin = g_totStall = g_totReinit = g_totSinkSkip = 0;
    g_totPendPeak = -1;
    g_pendTest = false;
    g_pendTestAtMs = g_pendTestDurMs = -1;
    g_pendTestFired = false;
    g_pendPeak = -1;
    g_pendDropping = false;
    g_pendDropFirstMs = g_pendRecoverMs = -1;

    // 私有诊断构建：待播堆积注入（仅在编译期带 SML_PRIVATE_DIAG 的构建里存在）
    const char* pt = std::getenv("SML_AUDIO_PENDING_TEST");
    if (pt && pt[0] && std::strncmp(pt, "off", 3) != 0) {
#if defined(SML_PRIVATE_DIAG)
        long long atMs = -1, durMs = 0;
        if (std::sscanf(pt, "%lld:%lld", &atMs, &durMs) == 2 && atMs >= 0 && durMs > 0 && durMs <= 2000) {
            g_pendTest = true;
            g_pendTestAtMs = atMs;
            g_pendTestDurMs = durMs;
        } else {
            std::printf("AUDIO official pending-test: 无法识别的 SML_AUDIO_PENDING_TEST=\"%s\"，按 off 运行（格式 atMs:durMs）\n", pt);
        }
#else
        std::printf("AUDIO official pending-test: 发布构建已剔除待播堆积注入，请求被拒绝，按 off 运行\n");
#endif
    }
    if (g_pendTest) {
        std::printf("AUDIO official pending-test: enabled at=%lldms dur=%lldms build=%s private=%s\n",
                    g_pendTestAtMs, g_pendTestDurMs, BuildTag(), PrivateTag());
    }

    ResetWindowState(g_audioStartMs);

    SDL_version sv;
    SDL_GetVersion(&sv);
    std::printf("AUDIO impl=official build=%s private=%s（渲染器=moonlight-qt SdlAudioRenderer，解码=libopus multistream，SDL=%d.%d.%d）\n",
                BuildTag(), PrivateTag(), sv.major, sv.minor, sv.patch);
    std::printf("AUDIO official config: audioConfiguration=0x%x channels=%d streams=%d coupled=%d samplesPerFrame=%d sampleRate=%d\n",
                g_audioConfiguration, g_origCfg.channelCount, g_origCfg.streams,
                g_origCfg.coupledStreams, g_origCfg.samplesPerFrame, g_origCfg.sampleRate);
    std::fflush(stdout);

    if (!InitializeAudioRenderer()) {
        std::printf("AUDIO official init failed: SDL 渲染器或 libopus multistream 解码器创建失败\n");
        std::fflush(stdout);
        return -1;
    }

    g_active.store(true);
    return 0;
}

void AudioStart() {
    if (!g_active.load()) return;
    if (const char* dp = std::getenv("SML_AUDIO_DUMP")) {
        if (dp[0]) {
            g_dumpF = std::fopen(dp, "wb");
            if (g_dumpF) std::printf("AUDIO official dump: %s（送进 SDL 队列的 float32 交织 PCM 原样落盘）\n", dp);
        }
    }
    if (const char* tp = std::getenv("SML_AUDIO_TRACE")) {
        if (tp[0]) {
            g_traceF = std::fopen(tp, "w");
            if (g_traceF) {
                std::fprintf(g_traceF, "# i kind arr_ms sub_ms end_ms pend_before dec_samples dropped dump_off\n");
                std::printf("AUDIO official trace: %s（逐帧到达/提交时间与 dump 偏移）\n", tp);
            }
        }
    }
    std::printf("AUDIO official stream started（SDL 设备在 prepareForPlayback 已启动；buffer 规则与 30/50 ms 判定沿用官方原文）\n");
    std::fflush(stdout);
}

void AudioStop() {
    // 官方实现在 stop 后由 cleanup 统一关设备；这里只释放锁/不做额外动作。
    if (!g_active.load()) return;
    std::printf("AUDIO official stop\n");
    std::fflush(stdout);
}

void AudioCleanup() {
    const bool wasActive = g_active.exchange(false);
    if (wasActive) {
        const long long now = NowMs();
        PrintWindow("FINAL", now);
        std::printf("AUDIO official summary: total_win=%lld recv=%lld plc=%lld dec=%lld decfail=%lld penddrop=%lld dropwin=%lld stall=%lld reinit=%lld pendmax=%d sinkskip=%lld dump_bytes=%lld\n",
                    now - g_audioStartMs, g_totPktCalls, g_totPlcCalls, g_totDecOk, g_totDecFail,
                    g_totPendDrops, g_totDropWin, g_totStall, g_totReinit, g_totPendPeak, g_totSinkSkip, g_dumpBytes);
        std::fflush(stdout);
    }
    if (g_renderer) {
        delete g_renderer;
        g_renderer = nullptr;
    }
    if (g_decoder) {
        opus_multistream_decoder_destroy(g_decoder);
        g_decoder = nullptr;
    }
    CloseInstrumentFiles();
    g_dropEndTicks = 0;
    g_sampleCount = 0;
}

void AudioPush(char* data, int len) {
    if (!g_active.load()) return;
    const long long tEntry = NowMs();
    const long long arrRel = tEntry - g_audioStartMs;
    g_lastPktMs.store(tEntry);
    const bool isPlc = (data == nullptr || len <= 0);
    if (!isPlc && g_firstPktMs.load() < 0) {
        long long expect = -1;
        g_firstPktMs.compare_exchange_strong(expect, arrRel);
    }

    // 私有诊断构建：待播堆积注入 —— 到了指定时刻在解码回调里阻塞 durMs，
    // 让收包线程把 LBQ 待播堆起来；唤醒后观察官方 >30 ms 丢帧行为。
#if defined(SML_PRIVATE_DIAG)
    if (g_pendTest && !g_pendTestFired && arrRel >= g_pendTestAtMs) {
        g_pendTestFired = true;
        const int before = LiGetPendingAudioDuration();
        std::printf("AUDIO official pending-test: at t+%lldms pending_before=%dms sleep=%lldms\n",
                    arrRel, before, g_pendTestDurMs);
        std::fflush(stdout);
        std::this_thread::sleep_for(std::chrono::milliseconds(g_pendTestDurMs));
        const int after = LiGetPendingAudioDuration();
        if (after > g_pendPeak) g_pendPeak = after;
        if (after > g_totPendPeak) g_totPendPeak = after;
        if (after > g_winPendPeak) g_winPendPeak = after;
        std::printf("AUDIO official pending-test: after_sleep t+%lldms pending_after_sleep=%dms (peak=%dms)\n",
                    NowMs() - g_audioStartMs, after, g_pendPeak);
        std::fflush(stdout);
    }
#endif

    // 官方：首帧把解码线程提到高优先级
    if (g_sampleCount == 0) {
        if (SDL_SetThreadPriority(SDL_THREAD_PRIORITY_HIGH) < 0) {
            std::printf("SDL[WARN] Unable to set audio thread to high priority: %s\n", SDL_GetError());
            std::fflush(stdout);
        }
    }

    // 官方：重开后的丢帧窗（SDL_GetTicks 判定）
    if (g_dropEndTicks != 0) {
        if (SDL_TICKS_PASSED(SDL_GetTicks(), g_dropEndTicks)) {
            g_dropEndTicks = 0;
            std::printf("SDL[INFO] Audio drop window has ended\n");
            std::fflush(stdout);
        } else {
            g_totDropWin++;
            g_winDropWin++;
            return;
        }
    }

    g_sampleCount++;
    if (isPlc) {
        g_totPlcCalls++;
        g_winPlcCalls++;
    } else {
        g_totPktCalls++;
        g_winPktCalls++;
    }

    if (g_renderer != nullptr && g_decoder != nullptr) {
        const int sampleSize = g_renderer->getAudioBufferSampleSize();
        const int frameSize = sampleSize * g_activeCfg.channelCount;
        int desiredBufferSize = frameSize * g_activeCfg.samplesPerFrame;
        void* buffer = g_renderer->getAudioBuffer(&desiredBufferSize);
        if (buffer != nullptr) {
            int samplesDecoded = 0;
            if (g_renderer->getAudioBufferFormat() == renderer_ns::IAudioRenderer::AudioFormat::Float32NE) {
                samplesDecoded = opus_multistream_decode_float(g_decoder,
                                                               (unsigned char*)data,
                                                               isPlc ? 0 : len,
                                                               (float*)buffer,
                                                               desiredBufferSize / frameSize,
                                                               0);
            } else {
                samplesDecoded = opus_multistream_decode(g_decoder,
                                                         (unsigned char*)data,
                                                         isPlc ? 0 : len,
                                                         (short*)buffer,
                                                         desiredBufferSize / frameSize,
                                                         0);
            }

            int bytesWritten = 0;
            if (samplesDecoded > 0) {
                bytesWritten = frameSize * samplesDecoded;
                g_totDecOk++;
                g_winDecOk++;
            } else {
                g_totDecFail++;
                g_winDecFail++;
            }

            const int pendBefore = LiGetPendingAudioDuration();
            if (pendBefore > g_totPendPeak) g_totPendPeak = pendBefore;
            if (pendBefore > g_winPendPeak) g_winPendPeak = pendBefore;

            // 0.11-E 卡6：本机静音（audiosink 0）= 仍收包、仍解码（上面 g_totDecOk/g_winDecOk 照加），
            // 只是不把 PCM 提交进 SDL 队列 → 本机扬声器不出声；音频设备、解码器、会话都不动，
            // 打开后下一包立刻恢复出声（不重连、不重挂）。
            if (!sml::AudioSinkEnabled()) {
                g_totSinkSkip++;
                g_winSinkSkip++;
                if (g_traceF) {
                    std::fprintf(g_traceF, "ATRACE i=%lld kind=%s arr=%lld sub=-1 end=-1 pend=%d dec=%d drop=sink off=%lld\n",
                                 g_frameIdx, isPlc ? "plc" : "data", arrRel, pendBefore, samplesDecoded, g_dumpBytes);
                }
                g_frameIdx++;
                AudioPrintStatsIfDue();
                return;
            }

            const long long tSub = NowMs() - g_audioStartMs;
            const long long dumpOff = g_dumpBytes;
            // 与官方 sdlaud.cpp submitAudio 同一判据：>30 ms 待播时这次不入 SDL 队列（丢弃）
            const bool droppedByPending = (bytesWritten > 0 && pendBefore > 30);
            if (droppedByPending) {
                g_totPendDrops++;
                g_winPendDrops++;
#if defined(SML_PRIVATE_DIAG)
                if (g_pendTest) {
                    if (!g_pendDropping) {
                        g_pendDropping = true;
                        g_pendDropFirstMs = arrRel;
                    }
                    std::printf("AUDIO official pending-drop: t+%lldms pending=%dms dec_samples=%d\n",
                                arrRel, pendBefore, samplesDecoded);
                    std::fflush(stdout);
                }
#else
                (void)g_pendDropping;
                (void)g_pendDropFirstMs;
#endif
            }

            const bool ok = g_renderer->submitAudio((unsigned)bytesWritten);
            const long long tEnd = NowMs() - g_audioStartMs;

            const bool wroteToQueue = (bytesWritten > 0 && !droppedByPending && ok);
            if (wroteToQueue) {
                if (g_dumpF) {
                    std::fwrite(buffer, 1, (size_t)bytesWritten, g_dumpF);
                }
                g_dumpBytes += bytesWritten;
                long long expect = -1;
                g_firstPlayMs.compare_exchange_strong(expect, tEnd);
            }

            if (g_traceF) {
                std::fprintf(g_traceF, "ATRACE i=%lld kind=%s arr=%lld sub=%lld end=%lld pend=%d dec=%d drop=%d off=%lld\n",
                             g_frameIdx, isPlc ? "plc" : "data", arrRel, tSub, tEnd,
                             pendBefore, samplesDecoded, droppedByPending ? 1 : 0, dumpOff);
            }
            g_frameIdx++;

#if defined(SML_PRIVATE_DIAG)
            if (g_pendTest && g_pendDropping && !droppedByPending && g_pendRecoverMs < 0) {
                g_pendRecoverMs = arrRel;
                std::printf("AUDIO official pending-test: recovered t+%lldms pending=%dms drop_frames=%lld peak=%dms\n",
                            arrRel, pendBefore, g_totPendDrops, g_pendPeak);
                std::fflush(stdout);
            }
#endif

            if (!ok) {
                std::printf("SDL[WARN] Reinitializing audio renderer after failure\n");
                std::fflush(stdout);
                opus_multistream_decoder_destroy(g_decoder);
                g_decoder = nullptr;
                delete g_renderer;
                g_renderer = nullptr;
                g_totStall++;
                g_winStall++;
            }
        }
    }

    // 官方：渲染器不在时每 200 个采样（1 秒）尝试重建一次
    if (g_renderer == nullptr && (g_sampleCount % 200) == 0) {
        const Uint32 reinitStart = SDL_GetTicks();
        if (InitializeAudioRenderer()) {
            const Uint32 reinitStop = SDL_GetTicks();
            g_dropEndTicks = reinitStop + (reinitStop - reinitStart);
            std::printf("SDL[INFO] Audio reinitialization took %u ms - starting drop window\n",
                        (unsigned)(reinitStop - reinitStart));
            std::fflush(stdout);
            g_totReinit++;
            g_winReinit++;
        }
    }

    AudioPrintStatsIfDue();
}

bool AudioActive() { return g_active.load(); }
long long AudioLastPacketMs() { return g_lastPktMs.load(); }
long long AudioFirstPacketMs() { return g_firstPktMs.load(); }
long long AudioFirstPlayMs() { return g_firstPlayMs.load(); }

// 0.4-C：--audio-probe。与官方 session.cpp 的 testAudio 同一条路径：用 SdlAudioRenderer
// （prepareForPlayback → SDL_OpenAudioDevice，want = 48000 Hz / F32 / max(480, 240*3) samples）
// 逐档试着打开 2 / 6 / 8 声道，打开成功就关闭。只探测，不驻留设备。
int AudioProbeChannels() {
    if (!g_sdlLogInstalled) {
        SDL_LogSetOutputFunction(SDLLogToStdout, nullptr);
        g_sdlLogInstalled = true;
    }
    struct Tier {
        const char* key;
        const char* label;
        int audioCfg;
        int channels;
    };
    static const Tier tiers[] = {
        {"stereo", "立体声", AUDIO_CONFIGURATION_STEREO, 2},
        {"surround51", "5.1", AUDIO_CONFIGURATION_51_SURROUND, 6},
        {"surround71", "7.1", AUDIO_CONFIGURATION_71_SURROUND, 8},
    };
    SDL_version sv;
    SDL_GetVersion(&sv);
    // 0.4-C：真设备能力 = 默认播放端点当前混音格式的声道数（WASAPI GetMixFormat）。
    // 查不到（0）一律按「未知」处理，界面不置灰；查到了就按「够不够该档声道数」给 cap。
    const int mixCh = ProbeDefaultRenderMixChannels();
    std::printf("AUDIOCAP probe=start sdl=%d.%d.%d mixCh=%d\n", sv.major, sv.minor, sv.patch, mixCh);
    std::fflush(stdout);
    for (const Tier& t : tiers) {
        OPUS_MULTISTREAM_CONFIGURATION cfg;
        std::memset(&cfg, 0, sizeof(cfg));
        cfg.sampleRate = 48000;
        cfg.channelCount = t.channels;
        cfg.samplesPerFrame = 240;  // 5 ms @ 48 kHz（官方默认包长）
        sml_official::SdlAudioRenderer* r = new sml_official::SdlAudioRenderer();
        const bool ok = r->prepareForPlayback(&cfg);
        const char* drv = SDL_GetCurrentAudioDriver();
        const char* err = SDL_GetError();
        const char* cap = mixCh <= 0 ? "unknown" : (mixCh >= t.channels ? "ok" : "no");
        std::printf("AUDIOCAP tier=%s label=%s config=0x%x channels=%d result=%s cap=%s mixCh=%d driver=%s reason=\"%s\"\n",
                    t.key, t.label, t.audioCfg, t.channels, ok ? "ok" : "fail", cap, mixCh,
                    drv ? drv : "", ok ? "" : (err ? err : "open failed"));
        std::fflush(stdout);
        delete r;
    }
    return 0;
}

}  // namespace official
}  // namespace sml