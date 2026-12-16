#include "sml_audio.h"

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
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <thread>
#include <vector>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/channel_layout.h>
#include <libavutil/samplefmt.h>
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
std::mutex g_winMtx;
int g_winBufMin = -1, g_winBufMax = -1;
long long g_winBufSum = 0, g_winBufN = 0;
long long g_winStartMs = 0;
long long g_winPktLast = 0, g_winLostLast = 0;

long long NowMs() {
    static const auto t0 = std::chrono::steady_clock::now();
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now() - t0).count();
}

int RingMs() {
    std::lock_guard<std::mutex> lk(g_ringMtx);
    return (int)((long long)g_ringCount * 1000 / kOutRate);
}

void BufSample() {
    // 待播时长 = 库内队列 + 环形缓冲，两个都是「已经收到但还没放出去」的音频。
    const int queueMs = LiGetPendingAudioDuration();
    const int ringMs = RingMs();
    const int pending = queueMs + ringMs;
    std::lock_guard<std::mutex> lk(g_winMtx);
    if (g_winBufMin < 0 || pending < g_winBufMin) g_winBufMin = pending;
    if (pending > g_winBufMax) g_winBufMax = pending;
    g_winBufSum += pending;
    g_winBufN++;
}

void RingPush(const int16_t* frames, int n) {
    if (n <= 0) return;
    std::lock_guard<std::mutex> lk(g_ringMtx);
    size_t need = g_ringCount + (size_t)n;
    if (need > (size_t)kRingCapFrames) {
        // 缓冲满：丢最旧的，并计数。正常路径不该走到这里（库队列 150 ms + 200 ms 环形）。
        const size_t over = need - (size_t)kRingCapFrames;
        g_ringHead = (g_ringHead + over) % (size_t)kRingCapFrames;
        g_ringCount -= over;
        g_drops.fetch_add((long long)over);
        g_winDrops.fetch_add((long long)over);
    }
    for (int f = 0; f < n; ++f) {
        const size_t idx = (g_ringHead + g_ringCount) % (size_t)kRingCapFrames;
        g_ring[idx * kOutChannels + 0] = frames[f * kOutChannels + 0];
        g_ring[idx * kOutChannels + 1] = frames[f * kOutChannels + 1];
        g_ringCount++;
    }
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

// 把解码出来的一帧（任意 ffmpeg 采样格式）转成交织 s16 并进环形缓冲。
void PushFrame(const AVFrame* frame) {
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
    g_lastPcm = pcm;
    RingPush(pcm.data(), n);
}

bool DecodePacket(const char* data, int len, int* gotFrames) {
    if (!g_dec) return false;
    AVPacket* pkt = av_packet_alloc();
    if (!pkt) return false;
    if (len > 0) {
        if (av_new_packet(pkt, len) != 0) {
            av_packet_free(&pkt);
            return false;
        }
        std::memcpy(pkt->data, data, (size_t)len);
    }
    const int sendRet = avcodec_send_packet(g_dec, len > 0 ? pkt : nullptr);
    av_packet_free(&pkt);
    // len==0（丢包占位）：送空包让解码器做 PLC。有的版本/解码器会直接报错，
    // 那就落到调用方的「重复上一帧」兜底，不静默丢。
    if (sendRet != 0 && sendRet != AVERROR(EAGAIN)) return false;

    AVFrame* frame = av_frame_alloc();
    if (!frame) return false;
    int frames = 0;
    while (true) {
        const int ret = avcodec_receive_frame(g_dec, frame);
        if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) break;
        if (ret != 0) break;
        PushFrame(frame);
        frames++;
        av_frame_unref(frame);
    }
    av_frame_free(&frame);
    if (gotFrames) *gotFrames = frames;
    return frames > 0;
}

void PushHeldFrame() {
    if (g_lastPcm.empty()) return;
    RingPush(g_lastPcm.data(), (int)(g_lastPcm.size() / kOutChannels));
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

bool InitWasapi() {
    const HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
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
        if (avail == 0) {
            sml::AudioPrintStatsIfDue();
            continue;
        }

        BYTE* buf = nullptr;
        if (FAILED(g_render->GetBuffer(avail, &buf))) break;

        const int ringMs = RingMs();
        int filled = 0;
        if (g_prefilling) {
            if (ringMs >= kPrebufferMs) {
                g_prefilling = false;
            }
        }
        if (!g_prefilling) {
            filled = RingRead((int16_t*)buf, (int)avail);
            if (filled < (int)avail) {
                // 欠载：剩下的补静音，然后回到预缓冲，等够 60 ms 再继续。
                // 口径是「宁多一点延迟」，所以不加速、不跳帧。
                std::memset(buf + (size_t)filled * kOutChannels * sizeof(int16_t), 0,
                            (size_t)((int)avail - filled) * kOutChannels * sizeof(int16_t));
                g_prefilling = true;
                g_realigns.fetch_add(1);
                g_winRealigns.fetch_add(1);
            }
        } else {
            std::memset(buf, 0, (size_t)avail * kOutChannels * sizeof(int16_t));
        }
        g_render->ReleaseBuffer(avail, 0);
        BufSample();
        sml::AudioPrintStatsIfDue();
    }
}

}  // namespace

namespace sml {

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
    {
        g_winBytes.store(0);
        g_winPlc.store(0);
        g_winDec.store(0);
        g_winDrops.store(0);
        g_winRealigns.store(0);
        std::lock_guard<std::mutex> lk(g_winMtx);
        g_winBufMin = g_winBufMax = -1;
        g_winBufSum = g_winBufN = 0;
        g_winStartMs = NowMs();
        g_winPktLast = g_winLostLast = 0;
    }
    g_prefilling = true;
    g_stop.store(false);
    g_active.store(true);
    return 0;
}

void AudioStart() {
    if (!g_active.load() || g_thread.joinable()) return;
    if (FAILED(g_client->Start())) {
        std::printf("AUDIO start failed: IAudioClient::Start 失败\n");
        return;
    }
    g_thread = std::thread(RenderLoop);
    std::printf("AUDIO stream started（共享模式，目标缓冲 %d ms，上限 %d ms）\n", kPrebufferMs,
                kRingCapMs);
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
    {
        std::lock_guard<std::mutex> lk(g_ringMtx);
        g_ring.clear();
        g_ringHead = 0;
        g_ringCount = 0;
    }
    g_lastPcm.clear();
}

void AudioPush(char* data, int len) {
    if (!g_active.load() || !g_dec) return;
    if (len <= 0) {
        // 库明确告诉我们这一包没了：叫解码器做 PLC；不行就重复上一帧（不静默丢）。
        int frames = 0;
        if (!DecodePacket(nullptr, 0, &frames) && frames == 0) PushHeldFrame();
        g_plc.fetch_add(1);
        g_winPlc.fetch_add(1);
    } else {
        g_bytes.fetch_add(len);
        g_winBytes.fetch_add(len);
        int frames = 0;
        if (!DecodePacket(data, len, &frames) && frames == 0) {
            // 解不出来也占住时间轴：重复上一帧，别让播放线程把它当成欠载。
            PushHeldFrame();
            return;
        }
        g_decFrames.fetch_add(1);
        g_winDec.fetch_add(1);
    }
    BufSample();
}

bool AudioActive() { return g_active.load(); }

void AudioPrintStatsIfDue() {
    if (!g_active.load()) return;
    const long long now = NowMs();
    long long elapsed = 0;
    long long bytes = 0, plc = 0, dec = 0, drops = 0, realigns = 0;
    int bufMin = -1, bufMax = -1, bufAvg = -1;
    {
        std::lock_guard<std::mutex> lk(g_winMtx);
        elapsed = now - g_winStartMs;
        if (elapsed < 10000) return;
        bytes = g_winBytes.exchange(0);
        plc = g_winPlc.exchange(0);
        dec = g_winDec.exchange(0);
        drops = g_winDrops.exchange(0);
        realigns = g_winRealigns.exchange(0);
        bufMin = g_winBufMin;
        bufMax = g_winBufMax;
        bufAvg = g_winBufN > 0 ? (int)(g_winBufSum / g_winBufN) : -1;
        g_winBufMin = g_winBufMax = -1;
        g_winBufSum = g_winBufN = 0;
        g_winStartMs = now;
    }
    RTP_AUDIO_STATS st;
    std::memset(&st, 0, sizeof(st));
    LiGetRTPAudioStats(&st);
    const long long pkt = (long long)st.packetCountAudio - g_winPktLast;
    const long long lost = (long long)st.packetCountFecFailed - g_winLostLast;
    g_winPktLast = (long long)st.packetCountAudio;
    g_winLostLast = (long long)st.packetCountFecFailed;
    // recv 口径与 VSTAT 一致：窗口内字节 × 8 / 窗口毫秒数 = kbps。
    const long long recvKbps = elapsed > 0 ? bytes * 8 / elapsed : 0;
    std::printf("ASTAT recv=%lld pkt=%lld lost=%lld plc=%lld dec=%lld buf=%d/%d/%d ms dev=%s\n",
                recvKbps, pkt > 0 ? pkt : 0, lost > 0 ? lost : 0, plc, dec, bufMin, bufAvg, bufMax,
                Narrow(g_devName).c_str());
    if (drops > 0) {
        std::printf("        audio drops=%lld realigns=%lld（缓冲满丢帧/重新预缓冲，本卡口径该为 0）\n",
                    drops, realigns);
    }
    std::fflush(stdout);
}

}  // namespace sml
