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

}  // namespace sml
