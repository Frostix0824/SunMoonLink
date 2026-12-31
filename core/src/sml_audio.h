// 0.3-06：客户端音频渲染器（WASAPI 共享模式 + FFmpeg Opus 解码）。
// 只服务串流播放这一条路：不采集、不上传、不做声道/码率档位（那些在 0.3-06b）。
#pragma once

#include <cstdint>
#include <string>

// Limelight.h 里的 typedef struct _OPUS_MULTISTREAM_CONFIGURATION {...}，这里只前向声明。
struct _OPUS_MULTISTREAM_CONFIGURATION;

namespace sml {

// 一次 10 秒窗口的音频观测值（只观测，不参与任何决策）。
struct AudioWindow {
    bool active = false;      // 本次会话音频是否真的初始化成功
    long long bytes = 0;      // 窗口内收到的 Opus 载荷字节（不含 FEC 冗余包）
    long long pkt = 0;        // 窗口内 RTP 音频包数
    long long lost = 0;       // 窗口内 FEC 没能救回来的包数
    long long plc = 0;        // 窗口内丢包占位（len==0）次数
    long long dec = 0;        // 窗口内成功解码并进播放缓冲的帧数
    long long drops = 0;      // 窗口内环形缓冲满而丢掉的旧帧数（宁可多延迟也不该发生）
    long long realigns = 0;   // 窗口内重新预缓冲次数
    long long stall = 0;      // 窗口内判定为解码停摆的次数（0.3-06b）
    long long reopen = 0;     // 窗口内重建解码上下文的次数（0.3-06b）
    long long trimMs = 0;     // 窗口内为收敛水位削掉的毫秒数（0.3-06b）
    int bufMinMs = -1;        // 窗口内待播毫秒数 min/avg/max（库队列 + 环形缓冲）
    int bufAvgMs = -1;
    int bufMaxMs = -1;
    const wchar_t* device = L"";
};

// audioConfiguration == 0 时不会走到这里（库侧跳过整条音频通路）。
int AudioInit(int audioConfiguration, const _OPUS_MULTISTREAM_CONFIGURATION* opusConfig);
void AudioStart();
void AudioStop();
void AudioCleanup();

// 库的 audio 解码线程调用：data==NULL / len==0 表示这一包丢了，要求 PLC。
void AudioPush(char* data, int len);

// 取走并重置一个统计窗口。同时负责「到 10 秒就打一行 ASTAT」的节奏，
// 调用点是播放线程（没有第二个后台线程）。
void AudioPrintStatsIfDue();

bool AudioActive();

// 0.3-06l L1：最近一次有音频包进环的时刻（本进程毫秒时钟），从未收到返回 0。
// 只给会话断线判定用：音频侧有没有在走，唯一权威来源就是这里。
long long AudioLastPacketMs();

// 0.3-06l V6b V2 首声证据（只观测，不参与任何决策；-1 = 还没有）。
// AudioFirstPacketMs 是「首包」：AudioPush 第一次收到非空载荷，只证明包到了，不能当首声。
// AudioFirstPlayMs   是「首声」：解码后第一次真的把音频帧写进声卡。
long long AudioFirstPacketMs();
long long AudioFirstPlayMs();

// 0.4-B：音频实现选择（同一二进制内两套实现，--audio-impl 切换，不需要重装）。
//   official = 官方 SdlAudioRenderer（原样搬入）+ libopus 原生 multistream 解码（默认）
//   legacy   = 0.3.x 自研 WASAPI + FFmpeg 解码（本版保留可回退，0.5 再删）
enum class AudioImpl {
    Official = 0,
    Legacy = 1,
};
void SetAudioImpl(AudioImpl impl);
AudioImpl GetAudioImpl();
const char* AudioImplName();  // "official" / "legacy"

// 当前实现对库声明的能力位（AUDIO_RENDERER_CALLBACKS.capabilities）。
// official: CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION（非慢解码，不给 SLOW_OPUS_DECODER）
// legacy:   0（与 0.3.x 一致，永远 5 ms 包长）
int AudioCapabilities();

// 0.4-C：面板「音量」的真后端 —— 本进程音频会话音量（ISimpleAudioVolume，见 sml_audio_session.cpp）。
// SetAudioVolumePercent(0..100) 记下目标值；ApplyProcessSessionVolume() 把值写到本进程在默认
// 播放设备上的系统会话（AudioInit 成功时调一次，未命中时 AudioPush 里继续重试）。
void SetAudioVolumePercent(int percent);
int AudioVolumePercent();
void ApplyProcessSessionVolume();

// 0.11-E 卡6：运行期本机出声开关（stdin `audiosink 0|1`，不重连、不重挂、实时生效）。
// 只决定本进程是否把解出来的 PCM 往本机扬声器输出：关闭时仍收包、仍解码，只是不输出。
// 不碰远端主机（--mute-host 是主机侧语义，与此无关），不关音频设备/通道。
void SetAudioSinkEnabled(bool on);
bool AudioSinkEnabled();

// 0.4-C：--audio-probe 入口 —— 用官方 SdlAudioRenderer 同一路径（SDL_OpenAudioDevice，48 kHz/F32/
// 240 samples）逐档尝试打开 2/6/8 声道，只探测后关闭，打印 AUDIOCAP 行供主进程判断置灰，返回 0。
int AudioProbe();

// 0.4-C：查默认播放端点（eRender/eConsole）的当前混音格式声道数；查不到返回 0（一律当「未知」，
// 界面据此不置灰）。只读设备属性，不打开音频客户端，不改任何配置。
int ProbeDefaultRenderMixChannels();

namespace legacy {
// 0.3.x 自研实现（sml_audio.cpp）。只由 sml_audio_dispatch.cpp 调用；外部一律走上面的 sml:: 入口。
int AudioInit(int audioConfiguration, const _OPUS_MULTISTREAM_CONFIGURATION* opusConfig);
void AudioStart();
void AudioStop();
void AudioCleanup();
void AudioPush(char* data, int len);
void AudioPrintStatsIfDue();
bool AudioActive();
long long AudioLastPacketMs();
long long AudioFirstPacketMs();
long long AudioFirstPlayMs();
// 丢包注入钩子与构建标记的权威定义在 sml_audio.cpp；official 的统计与诊断复用它们。
void DiagHooksInit();
long long DiagInjectedTotal();
const char* DiagBuildTag();
bool DiagIsPrivate();
}  // namespace legacy

}  // namespace sml
