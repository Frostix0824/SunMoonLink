// 0.4-B：moonlight-qt 官方音频实现（SdlAudioRenderer 原样搬入 + libopus 原生 multistream 解码）。
// 与 legacy（sml_audio.cpp，0.3.x 自研 WASAPI + FFmpeg 解码）并存，同一二进制内由 --audio-impl 切换。
#pragma once

#include <cstdint>

struct _OPUS_MULTISTREAM_CONFIGURATION;

namespace sml {
namespace official {

// 与 legacy 相同的接缝语义：ArInit 返非 0 会让库在 STAGE_AUDIO_STREAM_START 干净失败。
int AudioInit(int audioConfiguration, const _OPUS_MULTISTREAM_CONFIGURATION* opusConfig);
void AudioStart();
void AudioStop();
void AudioCleanup();

// 库的 audio 解码线程调用：data==NULL / len==0 表示这一包丢了，要求 PLC。
// official 走 libopus multistream 原生 PLC（opus_multistream_decode_float(NULL, 0, ...)）。
void AudioPush(char* data, int len);

// 到 10 秒打一行 ASTAT-O（由解码回调驱动，没有额外后台线程）。
void AudioPrintStatsIfDue();

bool AudioActive();
long long AudioLastPacketMs();
long long AudioFirstPacketMs();
long long AudioFirstPlayMs();

// 0.4-C：--audio-probe。用 SdlAudioRenderer（官方渲染器原样搬入）逐档探测
// 立体声(2) / 5.1(6) / 7.1(8) 在默认播放设备上能否打开，打印 AUDIOCAP 行后返回 0。
int AudioProbeChannels();

}  // namespace official
}  // namespace sml