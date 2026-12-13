// D3D11 flip-model presenter.
//
// Two GPU paths, decided once at the first frame:
//   1) NV12 shader views (zero-copy, only legal when the decode texture has a single slice)
//   2) ID3D11VideoProcessor (NV12 array-slice -> BGRA on the video engine, still no CPU touch)
//
// Measured fact behind path 2: a D3D11VA pool is one array texture, and D3D11 rejects an
// SRV whose plane slice index exceeds the array size (0x80070057 for 2*slice+plane), so
// per-plane sampling of an array NV12 texture is simply not expressible in D3D11.
//
// Also: FLIP_DISCARD + FRAME_LATENCY_WAITABLE_OBJECT(1) so Present(0,0) never blocks on vblank
// and never tears; ResizeBuffers failures are handled by rebuilding the whole swapchain.
#pragma once

#include <d3d11.h>
#include <dxgi1_6.h>
#include <string>
#include <mutex>
#include <windows.h>

namespace sml {

class Gpu;

// Where the video actually landed inside our client area, plus the size of the picture itself.
// This is the same arithmetic the "画幅映射" log line prints, published so input can invert it:
//   frame = (client - rect.origin) / rect.size * frameSize
// The black bars are simply the area of the buffer outside the rect, which is why an input path
// that clamps instead of rejecting makes clicks count on the host from empty space.
struct FrameMap {
    int bufW = 0, bufH = 0;      // our client area (what the swapchain was built for)
    int frameW = 0, frameH = 0;  // decoded video size
    int rx = 0, ry = 0, rw = 0, rh = 0;  // video rect inside the buffer, physics px
    bool valid() const { return rw > 0 && rh > 0 && frameW > 0 && frameH > 0; }
};

struct ColorParams {
    float yScale = 255.0f / 219.0f;
    float yBias = 16.0f / 255.0f;
    float cScale = 255.0f / 224.0f;
    float cBias = 128.0f / 255.0f;
    float rv = 1.5748f;
    float gu = 0.1873f;
    float gv = 0.4681f;
    float bu = 1.7908f;
    bool bt709 = true;
    bool fullRange = false;
    const char* name = "bt709 limited";

    static ColorParams FromFrame(int avColorspace, int avColorRange, int height);
};

class Renderer {
public:
    ~Renderer() { Shutdown(); }

    bool Init(Gpu* gpu, HWND hwnd, std::string* err);
    void Shutdown();

    bool SyncToClientArea(bool* skipped, std::string* err);

    // 0.3-07：切屏幕模式只换交换链形态，解码器与会话一概不动（不重连、不改码率/分辨率）。
    // on=true 走 SetFullscreenState(TRUE) 真独占；false 回到 flip-discard 窗口化交换链。
    bool SetFullscreen(bool on, std::string* err);
    // 0.3-07「实际大小」：1:1 像素，不缩放；画面比区域大就居中裁掉（黑边只出现在小画面一侧）。
    void SetScaleActual(bool on) { scaleActual_ = on; }
    bool fullscreen() const { return fullscreen_; }
    bool scaleActual() const { return scaleActual_; }

    bool Render(ID3D11Texture2D* tex, int arraySlice, int videoW, int videoH,
                const ColorParams& cp, std::string* err);

    HRESULT Present();
    void WaitForFrameSlot(unsigned timeoutMs);
    void RecreateSwapChain(std::string* err);

    unsigned clientW() const { return bufW_; }
    unsigned clientH() const { return bufH_; }
    const std::string& srvModeName() const { return srvModeName_; }

    // Thread-safe: the input thread reads this once per tick while the render thread rewrites it
    // on every geometry change. A whole FrameMap is published at once on purpose — half an update
    // (new rect, old frame size) would aim the mouse at the wrong pixel.
    bool GetFrameMap(FrameMap* out) const;

    // Debug only: read the last converted BGRA frame back to CPU and write a BMP.
    // Ground truth for "is the picture correct", independent of desktop screen capture.
    bool DumpConvBmp(const char* path, std::string* err);

    // Debug only: read back what is actually IN the swapchain back buffer (what Present would
    // show). Distinguishes "the draw produced black" from "the window/composition drops it".
    bool DumpBackBmp(const char* path, std::string* err);


    // Debug only: 8x8 grid of block-mean luma (0..255) from the last converted frame. Tolerant
    // comparison is required: a host repeating a capture re-encodes it, so the pixels differ by
    // quantization noise while showing the same picture. Exact byte or hash equality finds nothing.
    bool SampleConv(uint8_t out[64]);

private:
    bool DumpTexBmp(ID3D11Texture2D* src, const char* label, const char* path, std::string* err);
    bool CreateSwapChain(std::string* err);
    void DestroySwapChain();
    bool CreatePipeline(std::string* err);
    bool CreateRTV(std::string* err);
    void ReleaseRTV();
    bool MakeSRV(ID3D11Texture2D* tex, int plane, int slice, int mode, ID3D11ShaderResourceView** out);

    bool EnsureVideoProcessor(int vw, int vh, std::string* err);
    void DestroyVideoProcessor();
    bool ConvertToBgra(ID3D11Texture2D* tex, int slice, int vw, int vh, const ColorParams& cp,
                       ID3D11ShaderResourceView** out, std::string* err);
    void DrawQuad(ID3D11ShaderResourceView* srv0, ID3D11ShaderResourceView* srv1,
                  bool bgraPath, int videoW, int videoH, const ColorParams& cp,
                  float uvMaxX, float uvMaxY);

    Gpu* gpu_ = nullptr;
    HWND hwnd_ = nullptr;

    IDXGISwapChain1* swap_ = nullptr;
    IDXGISwapChain2* swap2_ = nullptr;
    HANDLE waitable_ = nullptr;
    ID3D11RenderTargetView* rtv_ = nullptr;
    unsigned bufW_ = 0;
    unsigned bufH_ = 0;
    bool fullscreen_ = false;    // 0.3-07：当前交换链是不是真独占
    bool scaleActual_ = false;   // 0.3-07「实际大小」：1:1，不缩放
    UINT flags_ = 0;             // 本次交换链用的 Flags（ResizeBuffers 必须与创建时一致）

    ID3D11VertexShader* vs_ = nullptr;
    ID3D11PixelShader* psYuv_ = nullptr;
    ID3D11PixelShader* psBgra_ = nullptr;
    ID3D11SamplerState* samp_ = nullptr;
    ID3D11Buffer* cb_ = nullptr;

    // direct NV12 sampling (single-slice textures only)
    int srvMode_ = -1;
    std::string srvModeName_ = "unknown";

    // video processor conversion path
    bool useVideoProcessor_ = false;
    ID3D11VideoDevice* videoDev_ = nullptr;
    ID3D11VideoContext* videoCtx_ = nullptr;
    ID3D11VideoProcessorEnumerator* vpEnum_ = nullptr;
    ID3D11VideoProcessor* vp_ = nullptr;
    ID3D11Texture2D* convTex_[2] = {nullptr, nullptr};
    ID3D11VideoProcessorOutputView* convOut_[2] = {nullptr, nullptr};
    ID3D11ShaderResourceView* convSrv_[2] = {nullptr, nullptr};
    int convW_ = 0;
    int convH_ = 0;
    int convIdx_ = 0;
    int lastConvIdx_ = -1;
    ID3D11Texture2D* hashStaging_ = nullptr;   // lazily created readback target for SampleConv
    bool vpLogged_ = false;

    // published geometry for the input thread (see GetFrameMap)
    mutable std::mutex mapMu_;
    FrameMap map_;
};

}  // namespace sml
