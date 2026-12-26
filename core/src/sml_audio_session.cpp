// 0.4-C：本进程音频会话音量（面板「音量」的真后端）。
// 卡面口径：「音量」作用于本进程音频会话音量 —— 用 Windows Core Audio 的
// ISimpleAudioVolume 在默认播放设备上找到属于本进程（GetCurrentProcessId）的会话，
// 调 SetMasterVolume(percent / 100)。不改 PCM、不进解码/提交路径：
// official（SDL 渲染器）与 legacy（自研 WASAPI）输出都在同一个进程会话上，因此两套实现都生效。
// 只做一件事：把面板给的百分比落到系统会话音量；不碰码率、缓冲、FEC 或声道。
#include "sml_audio.h"

#include <windows.h>
#include <mmdeviceapi.h>
#include <audiopolicy.h>
#include <audioclient.h>

#include <atomic>
#include <cstdio>

namespace sml {
namespace {

std::atomic<int> g_volumePercent{100};
std::atomic<int> g_appliedPercent{-1};
std::atomic<int> g_attempts{0};

}  // namespace

void SetAudioVolumePercent(int percent) {
    if (percent < 0) percent = 0;
    if (percent > 100) percent = 100;
    const int prev = g_volumePercent.exchange(percent);
    if (prev != percent) {
        // 值变了：允许下一次 Apply 重新写入会话
        g_appliedPercent.store(-1);
    }
}

int AudioVolumePercent() {
    return g_volumePercent.load();
}

void ApplyProcessSessionVolume() {
    const int want = g_volumePercent.load();
    if (g_appliedPercent.load() == want) return;

    const DWORD selfPid = GetCurrentProcessId();
    const HRESULT hrInit = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool needUninit = SUCCEEDED(hrInit);

    int matched = 0;
    long hrSet = 0;
    int sessionCount = 0;
    bool gotDevice = false;

    IMMDeviceEnumerator* enumerator = nullptr;
    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                  __uuidof(IMMDeviceEnumerator),
                                  reinterpret_cast<void**>(&enumerator));
    if (SUCCEEDED(hr) && enumerator) {
        IMMDevice* dev = nullptr;
        hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &dev);
        if (SUCCEEDED(hr) && dev) {
            gotDevice = true;
            IAudioSessionManager2* mgr = nullptr;
            hr = dev->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                               reinterpret_cast<void**>(&mgr));
            if (SUCCEEDED(hr) && mgr) {
                IAudioSessionEnumerator* ses = nullptr;
                hr = mgr->GetSessionEnumerator(&ses);
                if (SUCCEEDED(hr) && ses) {
                    ses->GetCount(&sessionCount);
                    for (int i = 0; i < sessionCount; ++i) {
                        IAudioSessionControl* ctl = nullptr;
                        if (FAILED(ses->GetSession(i, &ctl)) || !ctl) continue;
                        IAudioSessionControl2* ctl2 = nullptr;
                        if (SUCCEEDED(ctl->QueryInterface(__uuidof(IAudioSessionControl2),
                                                          reinterpret_cast<void**>(&ctl2))) && ctl2) {
                            DWORD pid = 0;
                            if (SUCCEEDED(ctl2->GetProcessId(&pid)) && pid == selfPid) {
                                ISimpleAudioVolume* vol = nullptr;
                                if (SUCCEEDED(ctl2->QueryInterface(__uuidof(ISimpleAudioVolume),
                                                                   reinterpret_cast<void**>(&vol))) && vol) {
                                    const HRESULT sh = vol->SetMasterVolume(static_cast<float>(want) / 100.0f, nullptr);
                                    if (SUCCEEDED(sh)) matched++;
                                    else hrSet = static_cast<long>(sh);
                                    vol->Release();
                                }
                            }
                            ctl2->Release();
                        }
                        ctl->Release();
                    }
                    ses->Release();
                }
                mgr->Release();
            }
            dev->Release();
        }
        enumerator->Release();
    }
    if (needUninit) CoUninitialize();

    if (matched > 0) {
        const int prev = g_appliedPercent.exchange(want);
        if (prev != want) {
            std::printf("AUDIO session volume: pid=%lu sessions=%d matched=%d SetMasterVolume=%.2f (--volume %d%%)\n",
                        static_cast<unsigned long>(selfPid), sessionCount, matched,
                        static_cast<float>(want) / 100.0f, want);
            std::fflush(stdout);
        }
        return;
    }

    // 会话还没出现（设备刚打开）或本进程还没有活动会话：只做有限次重试，日志别刷屏
    const int n = ++g_attempts;
    if (n == 1 || n == 50 || n == 200 || n == 400) {
        std::printf("AUDIO session volume: pid=%lu 尚未找到本进程会话（第 %d 次尝试，device=%s sessions=%d matched=0 hrSet=0x%lx，--volume %d%%）\n",
                    static_cast<unsigned long>(selfPid), n, gotDevice ? "ok" : "none", sessionCount,
                    static_cast<unsigned long>(hrSet), want);
        std::fflush(stdout);
    }
    if (n >= 400) {
        // 约 2 秒（400 帧 × 5 ms）仍找不到就放弃：不再在每帧热路径里枚举会话。
        // 把 applied 记成当前目标值，让快路径直接返回；用户改音量时 SetAudioVolumePercent 会清回 -1 重试。
        g_appliedPercent.store(want);
        std::printf("AUDIO session volume: 放弃等待本进程会话（尝试 %d 次仍无匹配，音量保持系统默认）\n", n);
        std::fflush(stdout);
    }
}

// 0.4-C：查默认播放端点的当前混音格式声道数。只读，不打开音频流。
int ProbeDefaultRenderMixChannels() {
    int channels = 0;
    const HRESULT hrInit = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool needUninit = SUCCEEDED(hrInit);
    IMMDeviceEnumerator* enumerator = nullptr;
    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                  __uuidof(IMMDeviceEnumerator),
                                  reinterpret_cast<void**>(&enumerator));
    if (SUCCEEDED(hr) && enumerator) {
        IMMDevice* dev = nullptr;
        hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &dev);
        if (SUCCEEDED(hr) && dev) {
            IAudioClient* client = nullptr;
            hr = dev->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                               reinterpret_cast<void**>(&client));
            if (SUCCEEDED(hr) && client) {
                WAVEFORMATEX* wfx = nullptr;
                if (SUCCEEDED(client->GetMixFormat(&wfx)) && wfx) {
                    channels = static_cast<int>(wfx->nChannels);
                    CoTaskMemFree(wfx);
                }
                client->Release();
            }
            dev->Release();
        }
        enumerator->Release();
    }
    if (needUninit) CoUninitialize();
    return channels;
}

}  // namespace sml