// 0.4-B：音频实现分发。两套实现编进同一个 smcore.exe，运行时用 --audio-impl 切换（无需重装）：
//   official（默认）= 官方 SdlAudioRenderer（原样搬入）+ libopus 原生 multistream 解码
//   legacy          = 0.3.x 自研 WASAPI + FFmpeg 解码（本版保留可回退，0.5 再删）
#include "sml_audio.h"
#include "sml_audio_official.h"

#include <Limelight.h>

#include <atomic>
#include <cstring>

namespace sml {
namespace {

std::atomic<int> g_impl{(int)AudioImpl::Official};
// 0.11-E 卡6：本机扬声器出声开关（默认开）。true=正常出声，false=只解码不输出（本机静音）。
std::atomic<bool> g_sinkEnabled{true};

}  // namespace

void SetAudioSinkEnabled(bool on) { g_sinkEnabled.store(on); }
bool AudioSinkEnabled() { return g_sinkEnabled.load(); }

void SetAudioImpl(AudioImpl impl) { g_impl.store((int)impl); }
AudioImpl GetAudioImpl() { return (AudioImpl)g_impl.load(); }
const char* AudioImplName() {
    return GetAudioImpl() == AudioImpl::Legacy ? "legacy" : "official";
}

int AudioCapabilities() {
    if (GetAudioImpl() == AudioImpl::Legacy) {
        // 与 0.3.x 一致：legacy 不声明任何能力位（包长恒 5 ms）
        return 0;
    }
    // 按官方 getAudioRendererCapabilities：所有渲染器都支持任意包长；
    // 只有慢 Opus 解码器（Steam Link）才额外给 SLOW_OPUS_DECODER，本构建（Windows x64）不是慢解码器，
    // 所以只给 SUPPORTS_ARBITRARY_AUDIO_DURATION：库侧在码率 <5000 kbps 时自动选 10 ms 包长，默认 5 ms。
    return CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION;
}

int AudioInit(int audioConfiguration, const _OPUS_MULTISTREAM_CONFIGURATION* opusConfig) {
    // 丢包注入钩子挂在库的 RTP 音频入口（RtpAudioQueue.c）；只在私有诊断构建里真注册，
    // 发布构建会打印拒绝行并按 off 运行。legacy 的 AudioInit 内部也会再调一次（幂等）。
    legacy::DiagHooksInit();
    const int rc = (GetAudioImpl() == AudioImpl::Legacy)
        ? legacy::AudioInit(audioConfiguration, opusConfig)
        : official::AudioInit(audioConfiguration, opusConfig);
    // 0.4-C：设备已在 AudioInit 里打开并开始播放 → 本进程会话应已存在，写入会话音量（失败会在 AudioPush 重试）
    if (rc == 0 && audioConfiguration != 0) ApplyProcessSessionVolume();
    return rc;
}

int AudioProbe() {
    // 声道能力探测只看默认（official）渲染路径：官方 SdlAudioRenderer 的 SDL 设备就是真串流时开的那个
    return official::AudioProbeChannels();
}

void AudioStart() {
    if (GetAudioImpl() == AudioImpl::Legacy) legacy::AudioStart();
    else official::AudioStart();
}

void AudioStop() {
    if (GetAudioImpl() == AudioImpl::Legacy) legacy::AudioStop();
    else official::AudioStop();
}

void AudioCleanup() {
    if (GetAudioImpl() == AudioImpl::Legacy) legacy::AudioCleanup();
    else official::AudioCleanup();
}

void AudioPush(char* data, int len) {
    // 0.4-C：会话还没拿到（或音量值刚改）时在这里补写；已写成功时是两次原子读，零开销
    ApplyProcessSessionVolume();
    if (GetAudioImpl() == AudioImpl::Legacy) legacy::AudioPush(data, len);
    else official::AudioPush(data, len);
}

void AudioPrintStatsIfDue() {
    if (GetAudioImpl() == AudioImpl::Legacy) legacy::AudioPrintStatsIfDue();
    else official::AudioPrintStatsIfDue();
}

bool AudioActive() {
    if (GetAudioImpl() == AudioImpl::Legacy) return legacy::AudioActive();
    return official::AudioActive();
}

long long AudioLastPacketMs() {
    if (GetAudioImpl() == AudioImpl::Legacy) return legacy::AudioLastPacketMs();
    return official::AudioLastPacketMs();
}

long long AudioFirstPacketMs() {
    if (GetAudioImpl() == AudioImpl::Legacy) return legacy::AudioFirstPacketMs();
    return official::AudioFirstPacketMs();
}

long long AudioFirstPlayMs() {
    if (GetAudioImpl() == AudioImpl::Legacy) return legacy::AudioFirstPlayMs();
    return official::AudioFirstPlayMs();
}

}  // namespace sml