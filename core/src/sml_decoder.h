// FFmpeg D3D11VA hardware decoder that writes straight into textures we can sample.
//
// Key points:
//  * The AVHWDeviceContext wraps *our* ID3D11Device, so decoder output textures live on the
//    same device as the presenter (no cross-device copies).
//  * We own the frames context and set D3D11_BIND_SHADER_RESOURCE on the pool, so every
//    decoded frame is directly usable as a shader resource: zero-copy present.
//  * The pool is a single array texture (FFmpeg's d3d11va decoder requires that).
#pragma once

#include <string>

// d3d11.h pulls in C++ operator overloads; it must stay outside extern "C".
#include <d3d11.h>
#include <windows.h>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}

namespace sml {

class Gpu;

class Decoder {
public:
    ~Decoder() { Close(); }

    bool Open(const std::string& path, Gpu* gpu, int fpsOverride, std::string* err);
    void Close();

    // Phase C (network mode): no demuxer. The caller pushes complete Annex-B access units
    // (SPS/PPS/IDR/slice concatenated) and pulls decoded frames. Same D3D11VA pool as file mode,
    // so the renderer path is identical.
    bool OpenStream(Gpu* gpu, int hintW, int hintH, AVCodecID codecId, bool tenBit, std::string* err);
    /* 0.3-04：解码器优先级。backend 只认 "d3d11va"（零拷贝硬解）与 "software"
       （CPU 解码后把 NV12/P010 传进 D3D11 纹理，画面路径与硬解一致）。
       一次 Open 只建一个后端；候选顺序与失败回退由调用方（smcore）决定。 */
    bool OpenStreamWith(Gpu* gpu, int hintW, int hintH, AVCodecID codecId, bool tenBit,
                        const std::string& backend, std::string* err);
    const std::string& backend() const { return backend_; }
    bool hardware() const { return backend_ != "software"; }
    bool FeedPacket(const uint8_t* data, int len, bool keyframe, std::string* err);
    AVFrame* PullFrame(std::string* err, double* decodeMs);
    int codecWidth() const { return codec_ ? codec_->width : 0; }
    int codecHeight() const { return codec_ ? codec_->height : 0; }

    // Returns a frame the caller owns (free with ReleaseFrame). nullptr + empty err means EOF.
    AVFrame* Next(std::string* err, double* decodeMs);

    double PtsSeconds(const AVFrame* f) const;

    bool eof() const { return eof_; }
    double fps() const { return fps_; }
    int width() const { return w_; }
    int height() const { return h_; }
    const std::string& codecName() const { return codecName_; }
    const std::string& hwName() const { return hwName_; }
    int poolSize() const { return poolSize_; }
    int64_t framesDecoded() const { return framesDecoded_; }
    int reconfigures() const { return reconfigures_; }

    static void ReleaseFrame(AVFrame* f);
    static std::string AvErr(int err);

    // Probe the real picture size of an Annex-B access unit (SPS/PPS + first slice) using a
    // throwaway software decoder. Needed when the stream changes SPS mid-flight: the hw decoder
    // must be reopened at the new size *before* the switch-point IDR is fed, otherwise that IDR
    // is decoded into a wrong-size pool, gets dropped, and the following GOP has no reference.
    static bool ProbeAuSize(const uint8_t* data, int len, int* outW, int* outH);

private:
    static AVPixelFormat GetFormat(AVCodecContext* ctx, const AVPixelFormat* fmts);
    bool OpenCodec(Gpu* gpu, int codecId, std::string* err);
    bool OpenCodecSoftware(Gpu* gpu, int codecId, std::string* err);
    bool CheckFirstFrame(std::string* err);
    bool CreateHwDevice(std::string* err);
    bool CreateFramesContext(int w, int h, bool tenBit, std::string* err);
    bool Reconfigure(int w, int h, std::string* err);
    /* 0.3-04 软件解码：把 CPU 解出来的 NV12/yuv420p/P010 帧传进 D3D11 纹理，
       输出一个和硬解同形的 AVFrame（data[0]=纹理、data[1]=切片号），渲染器不用改。 */
    bool UploadSoftwareFrame(AVFrame* src, AVFrame** out, std::string* err);
    bool EnsureSwTextures(int w, int h, bool tenBit, std::string* err);
    void ReleaseSwTextures();

    AVFormatContext* fmt_ = nullptr;
    AVCodecContext* codec_ = nullptr;
    AVBufferRef* devRef_ = nullptr;
    AVBufferRef* framesRef_ = nullptr;
    AVFrame* frame_ = nullptr;
    AVPacket* pkt_ = nullptr;
    AVPacket* lastSent_ = nullptr;
    ID3D11Device* gpuDevice_ = nullptr;
    ID3D11DeviceContext* gpuContext_ = nullptr;
    int vs_ = -1;
    int w_ = 0;
    int h_ = 0;
    int codedW_ = 0;
    int codedH_ = 0;
    int poolSize_ = 0;
    bool streamMode_ = false;
    double fps_ = 60.0;
    bool eof_ = false;
    bool eofSent_ = false;
    bool tenBit_ = false;      // 协商到 Main10（HDR）时，D3D11VA 的池子要按 P010 建
    bool checkedFirstFrame_ = false;
    int failStreak_ = 0;
    int64_t framesDecoded_ = 0;
    int reconfigures_ = 0;
    std::string codecName_;
    std::string hwName_;
    // 0.3-04：本路实际用的解码后端（"d3d11va" / "software"），重开解码器时沿用。
    std::string backend_ = "d3d11va";
    // 软件解码上屏用的纹理环：解码线程逐个往里写，渲染器当场就画出去了。
    static constexpr int kSwTexCount = 4;
    ID3D11Texture2D* swTex_[kSwTexCount] = {nullptr, nullptr, nullptr, nullptr};
    int swTexIdx_ = 0;
    int swTexW_ = 0;
    int swTexH_ = 0;
    bool swTexTenBit_ = false;
    // 软件解码帧 -> BGRA 的转换器（只在 software 后端用到，硬解一路不碰）
    SwsContext* sws_ = nullptr;
};

}  // namespace sml
