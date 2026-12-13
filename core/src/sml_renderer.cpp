#include "sml_renderer.h"

#include "sml_gpu.h"
#include "sml_log.h"

#include <algorithm>
#include <chrono>
#include <d3dcompiler.h>
#include <cstring>
#include <vector>

#pragma comment(lib, "d3dcompiler.lib")

namespace sml {

namespace {

const UINT kSwapFlags = DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT;

const char* kShaderSource = R"(
cbuffer Params : register(b0)
{
    float4 rectPx;    // x, y, width, height in client pixels
    float4 screenPx;  // client width, client height, unused, unused
    float4 yuvA;      // yScale, yBias, cScale, cBias
    float4 yuvM;      // rv, gu, gv, bu
    float4 uvMax;     // visible/total texture size (crops coded padding, e.g. 1080 of 1088)
};

struct VSOut
{
    float4 pos : SV_POSITION;
    float2 uv  : TEXCOORD0;
};

VSOut VSMain(uint id : SV_VertexID)
{
    // 两个三角形正好铺满矩形（6 个顶点）。早先用的是全屏大三角形（顶点到 3/-1），
    // 那条路径在 rx>0 或 rh<缓冲高时会画到矩形外面：多出来的区域 uv>1，被 clamp
    // 采成边缘像素，表现为「黑边只出现在左边/上边，右边/下边是拖影」。
    static const float2 kCorners[6] = {
        float2(0, 0), float2(1, 0), float2(0, 1),
        float2(1, 0), float2(1, 1), float2(0, 1),
    };
    float2 t = kCorners[id];
    float2 px = rectPx.xy + t * rectPx.zw;
    float2 ndc = float2(px.x / screenPx.x * 2.0 - 1.0, 1.0 - px.y / screenPx.y * 2.0);
    VSOut o;
    o.pos = float4(ndc, 0.0, 1.0);
    o.uv = t;
    return o;
}

Texture2DArray<float4> texY  : register(t0);
Texture2DArray<float4> texUV : register(t1);
Texture2D<float4> texBgra : register(t2);
SamplerState samp : register(s0);

float4 PSYuv(VSOut i) : SV_TARGET
{
    float2 tuv = i.uv * uvMax.xy;
    float  y  = texY.SampleLevel(samp, float3(tuv, 0.0), 0.0).x;
    float2 uv = texUV.SampleLevel(samp, float3(tuv, 0.0), 0.0).xy;

    y = (y - yuvA.y) * yuvA.x;
    float u = (uv.x - yuvA.w) * yuvA.z;
    float v = (uv.y - yuvA.w) * yuvA.z;

    float3 rgb;
    rgb.r = y + yuvM.x * v;
    rgb.g = y - yuvM.y * u - yuvM.z * v;
    rgb.b = y + yuvM.w * u;
    return float4(saturate(rgb), 1.0);
}

float4 PSBgra(VSOut i) : SV_TARGET
{
    return float4(texBgra.SampleLevel(samp, i.uv * uvMax.xy, 0.0).rgb, 1.0);
}
)";

struct ParamsBuf {
    float rect[4];
    float screen[4];
    float yuvA[4];
    float yuvM[4];
    float uvMax[4];
};
static_assert(sizeof(ParamsBuf) == 80, "cbuffer must stay 80 bytes");

bool Compile(const char* entry, const char* target, ID3DBlob** out, std::string* err) {
    ID3DBlob* blob = nullptr;
    ID3DBlob* errBlob = nullptr;
    HRESULT hr = D3DCompile(kShaderSource, strlen(kShaderSource), "sml_shader.hlsl", nullptr,
                            nullptr, entry, target, D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &blob, &errBlob);
    if (FAILED(hr)) {
        std::string msg = std::string("shader compile failed (") + entry + "): " + HrText(hr);
        if (errBlob) {
            msg += "\n";
            msg += (const char*)errBlob->GetBufferPointer();
            errBlob->Release();
        }
        *err = msg;
        LOGE("%s", msg.c_str());
        return false;
    }
    if (errBlob) errBlob->Release();
    *out = blob;
    return true;
}

}  // namespace

ColorParams ColorParams::FromFrame(int avColorspace, int avColorRange, int height) {
    ColorParams p;
    bool bt601 = false;
    switch (avColorspace) {
        case 5: case 6: bt601 = true; break;   // BT470BG / SMPTE170M
        case 1: case 9: case 10: bt601 = false; break;  // BT709 / BT2020
        default: bt601 = (height < 720); break;
    }
    p.bt709 = !bt601;
    if (bt601) {
        p.rv = 1.402f;
        p.gu = 0.344136f;
        p.gv = 0.714136f;
        p.bu = 1.772f;
        p.name = "bt601 limited";
    } else {
        p.rv = 1.5748f;
        p.gu = 0.1873f;
        p.gv = 0.4681f;
        p.bu = 1.7908f;
        p.name = "bt709 limited";
    }
    if (avColorRange == 2) {  // AVCOL_RANGE_JPEG
        p.yScale = 1.0f;
        p.yBias = 0.0f;
        p.cScale = 1.0f;
        p.cBias = 0.5f;
        p.fullRange = true;
        p.name = bt601 ? "bt601 full" : "bt709 full";
    }
    return p;
}

bool Renderer::Init(Gpu* gpu, HWND hwnd, std::string* err) {
    gpu_ = gpu;
    hwnd_ = hwnd;
    if (!CreatePipeline(err)) return false;
    if (!CreateSwapChain(err)) return false;
    return true;
}

bool Renderer::CreatePipeline(std::string* err) {
    ID3DBlob* vsb = nullptr;
    ID3DBlob* psYuvb = nullptr;
    ID3DBlob* psBgraB = nullptr;
    if (!Compile("VSMain", "vs_5_0", &vsb, err)) return false;
    if (!Compile("PSYuv", "ps_5_0", &psYuvb, err)) {
        vsb->Release();
        return false;
    }
    if (!Compile("PSBgra", "ps_5_0", &psBgraB, err)) {
        vsb->Release();
        psYuvb->Release();
        return false;
    }
    HRESULT hr = gpu_->dev()->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(),
                                                 nullptr, &vs_);
    vsb->Release();
    if (FAILED(hr)) {
        *err = "CreateVertexShader failed: " + HrText(hr);
        return false;
    }
    hr = gpu_->dev()->CreatePixelShader(psYuvb->GetBufferPointer(), psYuvb->GetBufferSize(),
                                        nullptr, &psYuv_);
    psYuvb->Release();
    if (FAILED(hr)) {
        *err = "CreatePixelShader(Yuv) failed: " + HrText(hr);
        return false;
    }
    hr = gpu_->dev()->CreatePixelShader(psBgraB->GetBufferPointer(), psBgraB->GetBufferSize(),
                                        nullptr, &psBgra_);
    psBgraB->Release();
    if (FAILED(hr)) {
        *err = "CreatePixelShader(Bgra) failed: " + HrText(hr);
        return false;
    }

    D3D11_SAMPLER_DESC sd{};
    sd.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
    sd.AddressU = sd.AddressV = sd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.ComparisonFunc = D3D11_COMPARISON_NEVER;
    sd.MaxLOD = D3D11_FLOAT32_MAX;
    hr = gpu_->dev()->CreateSamplerState(&sd, &samp_);
    if (FAILED(hr)) {
        *err = "CreateSamplerState failed: " + HrText(hr);
        return false;
    }

    D3D11_BUFFER_DESC bd{};
    bd.ByteWidth = sizeof(ParamsBuf);
    bd.Usage = D3D11_USAGE_DYNAMIC;
    bd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    bd.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
    hr = gpu_->dev()->CreateBuffer(&bd, nullptr, &cb_);
    if (FAILED(hr)) {
        *err = "CreateBuffer(cb) failed: " + HrText(hr);
        return false;
    }

    gpu_->dev()->QueryInterface(__uuidof(ID3D11VideoDevice), (void**)&videoDev_);
    gpu_->ctx()->QueryInterface(__uuidof(ID3D11VideoContext), (void**)&videoCtx_);
    if (videoDev_ && videoCtx_) {
        LOGI("video processor available on this device");
    } else {
        LOGW("ID3D11VideoDevice/Context unavailable (device created without VIDEO_SUPPORT?)");
    }
    return true;
}

bool Renderer::CreateSwapChain(std::string* err) {
    RECT rc{};
    GetClientRect(hwnd_, &rc);
    unsigned w = (unsigned)(rc.right - rc.left);
    unsigned h = (unsigned)(rc.bottom - rc.top);
    if (w < 8) w = 8;
    if (h < 8) h = 8;
    // 0.3-07：独占全屏的交换链按整块输出算尺寸（窗口此刻已被铺到监视器上，
    // 这里只是兜一层，避免客户区还没跟上时建出一个错误的缓冲尺寸）。
    if (fullscreen_) {
        HMONITOR mon = MonitorFromWindow(hwnd_, MONITOR_DEFAULTTONEAREST);
        MONITORINFO mi{};
        mi.cbSize = sizeof(mi);
        if (GetMonitorInfoW(mon, &mi)) {
            w = (unsigned)(mi.rcMonitor.right - mi.rcMonitor.left);
            h = (unsigned)(mi.rcMonitor.bottom - mi.rcMonitor.top);
        }
    }

    DXGI_SWAP_CHAIN_DESC1 d{};
    d.Width = w;
    d.Height = h;
    d.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    d.Stereo = FALSE;
    d.SampleDesc.Count = 1;
    d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
    d.BufferCount = 2;
    d.Scaling = DXGI_SCALING_STRETCH;
    // 独占走 blt 模型（flip + SetFullscreenState 在 Windows 上不受支持），窗口走原来的
    // flip-discard + 可等待对象。两条路只是呈现形态不同，解码/上屏内容完全一样。
    d.SwapEffect = fullscreen_ ? DXGI_SWAP_EFFECT_DISCARD : DXGI_SWAP_EFFECT_FLIP_DISCARD;
    d.AlphaMode = DXGI_ALPHA_MODE_IGNORE;
    d.Flags = fullscreen_ ? 0 : kSwapFlags;

    DXGI_SWAP_CHAIN_FULLSCREEN_DESC fs{};
    fs.Windowed = FALSE;
    fs.Scaling = DXGI_MODE_SCALING_UNSPECIFIED;
    fs.ScanlineOrdering = DXGI_MODE_SCANLINE_ORDER_UNSPECIFIED;

    HRESULT hr = gpu_->factory()->CreateSwapChainForHwnd(gpu_->dev(), hwnd_, &d,
                                                         nullptr, nullptr,
                                                         &swap_);
    LOGI("disp: CreateSwapChainForHwnd -> %s", HrText(hr).c_str());
    if (FAILED(hr)) {
        *err = "CreateSwapChainForHwnd failed: " + HrText(hr);
        LOGE("%s", err->c_str());
        return false;
    }
    gpu_->factory()->MakeWindowAssociation(hwnd_, DXGI_MWA_NO_ALT_ENTER);
    flags_ = d.Flags;

    if (fullscreen_) {
        // 先把窗口/交换链钉到输出当前的显示模式，再进独占。不钉的话 DXGI 会自己挑一个
        // 「最近似」的模式，180Hz 屏上会真的去改一次显示模式，画面要黑一秒多。
        IDXGIOutput* out = nullptr;
        if (SUCCEEDED(swap_->GetContainingOutput(&out)) && out) {
            DXGI_OUTPUT_DESC od{};
            out->GetDesc(&od);
            DEVMODEW dm{};
            dm.dmSize = sizeof(dm);
            if (EnumDisplaySettingsW(od.DeviceName, ENUM_CURRENT_SETTINGS, &dm)) {
                DXGI_MODE_DESC md{};
                md.Width = dm.dmPelsWidth;
                md.Height = dm.dmPelsHeight;
                md.RefreshRate.Numerator = dm.dmDisplayFrequency;
                md.RefreshRate.Denominator = 1;
                md.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
                md.ScanlineOrdering = DXGI_MODE_SCANLINE_ORDER_UNSPECIFIED;
                md.Scaling = DXGI_MODE_SCALING_UNSPECIFIED;
                const auto tr = std::chrono::steady_clock::now();
                swap_->ResizeTarget(&md);
                LOGI("disp: 独占目标模式 %ux%u@%uHz（ResizeTarget %.0f ms）", md.Width, md.Height,
                     md.RefreshRate.Numerator,
                     std::chrono::duration<double, std::milli>(
                         std::chrono::steady_clock::now() - tr).count());
            }
        }
        const auto t0 = std::chrono::steady_clock::now();
        HRESULT fhr = swap_->SetFullscreenState(TRUE, out);
        const double fsMs = std::chrono::duration<double, std::milli>(
                                std::chrono::steady_clock::now() - t0).count();
        LOGI("disp: SetFullscreenState(TRUE) -> %s（%.0f ms）", HrText(fhr).c_str(), fsMs);
        if (out) out->Release();
        if (FAILED(fhr)) LOGW("SetFullscreenState(TRUE) 失败，呈现面仍是全屏尺寸的窗口");
    }

    if (!fullscreen_ && SUCCEEDED(swap_->QueryInterface(IID_PPV_ARGS(&swap2_))) && swap2_) {
        hr = swap2_->SetMaximumFrameLatency(1);
        if (FAILED(hr)) LOGW("SetMaximumFrameLatency(1) failed: %s", HrText(hr).c_str());
        waitable_ = swap2_->GetFrameLatencyWaitableObject();
        if (!waitable_) LOGW("no frame latency waitable object (pacing falls back to timestamps)");
    } else if (!fullscreen_) {
        LOGW("IDXGISwapChain2 unavailable");
    }

    bufW_ = w;
    bufH_ = h;
    LOGI("swapchain created: %ux%u %s, buffers=2, latency=%s", w, h,
         fullscreen_ ? "blt/fullscreen" : "flip-discard",
         waitable_ ? "waitable/1" : "default");
    return CreateRTV(err);
}

/* 0.3-07：切屏幕模式只重建交换链，不动解码器、不重发 ANNOUNCE、不改分辨率/帧率/码率。
   这就是「切模式不断流」的实现口径：会话层完全不知道这件事发生过。 */
bool Renderer::SetFullscreen(bool on, std::string* err) {
    err->clear();
    if (on == fullscreen_) return true;
    if (fullscreen_ && swap_) {
        const auto t0 = std::chrono::steady_clock::now();
        const HRESULT hr = swap_->SetFullscreenState(FALSE, nullptr);
        LOGI("disp: SetFullscreenState(FALSE) -> %s（%.0f ms）", HrText(hr).c_str(),
             std::chrono::duration<double, std::milli>(
                 std::chrono::steady_clock::now() - t0).count());
    }
    fullscreen_ = on;
    RecreateSwapChain(err);
    return swap_ != nullptr && rtv_ != nullptr;
}

bool Renderer::CreateRTV(std::string* err) {
    ID3D11Texture2D* bb = nullptr;
    HRESULT hr = swap_->GetBuffer(0, IID_PPV_ARGS(&bb));
    if (FAILED(hr) || !bb) {
        *err = "swapchain GetBuffer(0) failed: " + HrText(hr);
        return false;
    }
    hr = gpu_->dev()->CreateRenderTargetView(bb, nullptr, &rtv_);
    bb->Release();
    if (FAILED(hr)) {
        *err = "CreateRenderTargetView failed: " + HrText(hr);
        return false;
    }
    return true;
}

void Renderer::ReleaseRTV() {
    if (rtv_) {
        rtv_->Release();
        rtv_ = nullptr;
    }
}

void Renderer::DestroySwapChain() {
    ReleaseRTV();
    if (swap2_) {
        swap2_->Release();
        swap2_ = nullptr;
    }
    if (swap_) {
        // 独占态必须先退出来再释放，否则 DXGI 留着整块输出不放
        BOOL isFs = FALSE;
        if (SUCCEEDED(swap_->GetFullscreenState(&isFs, nullptr)) && isFs) {
            swap_->SetFullscreenState(FALSE, nullptr);
        }
        swap_->Release();
        swap_ = nullptr;
    }
    if (waitable_) {
        CloseHandle(waitable_);
        waitable_ = nullptr;
    }
}

void Renderer::DestroyVideoProcessor() {
    for (int i = 0; i < 2; ++i) {
        if (convSrv_[i]) { convSrv_[i]->Release(); convSrv_[i] = nullptr; }
        if (convOut_[i]) { convOut_[i]->Release(); convOut_[i] = nullptr; }
        if (convTex_[i]) { convTex_[i]->Release(); convTex_[i] = nullptr; }
    }
    if (vp_) { vp_->Release(); vp_ = nullptr; }
    if (vpEnum_) { vpEnum_->Release(); vpEnum_ = nullptr; }
    if (hashStaging_) { hashStaging_->Release(); hashStaging_ = nullptr; }
    convW_ = convH_ = 0;
    convIdx_ = 0;
}

void Renderer::Shutdown() {
    DestroySwapChain();
    DestroyVideoProcessor();
    if (videoCtx_) { videoCtx_->Release(); videoCtx_ = nullptr; }
    if (videoDev_) { videoDev_->Release(); videoDev_ = nullptr; }
    if (cb_) { cb_->Release(); cb_ = nullptr; }
    if (samp_) { samp_->Release(); samp_ = nullptr; }
    if (psBgra_) { psBgra_->Release(); psBgra_ = nullptr; }
    if (psYuv_) { psYuv_->Release(); psYuv_ = nullptr; }
    if (vs_) { vs_->Release(); vs_ = nullptr; }
    srvMode_ = -1;
    srvModeName_ = "unknown";
    useVideoProcessor_ = false;
    vpLogged_ = false;
    gpu_ = nullptr;
    hwnd_ = nullptr;
}

void Renderer::RecreateSwapChain(std::string* err) {
    LOGW("rebuilding the whole swapchain");
    const auto t0 = std::chrono::steady_clock::now();
    DestroySwapChain();
    const double dMs = std::chrono::duration<double, std::milli>(
                           std::chrono::steady_clock::now() - t0).count();
    const auto t1 = std::chrono::steady_clock::now();
    if (!CreateSwapChain(err)) LOGE("swapchain rebuild failed: %s", err->c_str());
    LOGI("disp: 重建交换链 销毁 %.0f ms / 建链 %.0f ms", dMs,
         std::chrono::duration<double, std::milli>(
             std::chrono::steady_clock::now() - t1).count());
}

bool Renderer::SyncToClientArea(bool* skipped, std::string* err) {
    *skipped = false;
    err->clear();
    if (!swap_) return false;

    RECT rc{};
    if (!GetClientRect(hwnd_, &rc)) {
        *err = "GetClientRect failed";
        return false;
    }
    unsigned w = (unsigned)(rc.right - rc.left);
    unsigned h = (unsigned)(rc.bottom - rc.top);

    // Degenerate client area (minimized) is the classic ResizeBuffers failure trigger.
    if (w == 0 || h == 0) {
        *skipped = true;
        return true;
    }
    if (rtv_ && w == bufW_ && h == bufH_) return true;

    ReleaseRTV();  // ResizeBuffers needs zero outstanding references to the back buffers
    HRESULT hr = swap_->ResizeBuffers(0, w, h, DXGI_FORMAT_UNKNOWN, flags_);
    if (FAILED(hr)) {
        LOGW("ResizeBuffers(%ux%u) failed: %s -> full swapchain rebuild", w, h, HrText(hr).c_str());
        RecreateSwapChain(err);
        return swap_ != nullptr && rtv_ != nullptr;
    }
    bufW_ = w;
    bufH_ = h;
    LOGI("ResizeBuffers ok: %ux%u", w, h);
    return CreateRTV(err);
}

bool Renderer::MakeSRV(ID3D11Texture2D* tex, int plane, int slice, int mode,
                       ID3D11ShaderResourceView** out) {
    D3D11_TEXTURE2D_DESC td{};
    tex->GetDesc(&td);
    D3D11_SHADER_RESOURCE_VIEW_DESC sd{};
    sd.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2DARRAY;
    sd.Texture2DArray.MostDetailedMip = 0;
    sd.Texture2DArray.MipLevels = 1;
    sd.Texture2DArray.ArraySize = 1;
    sd.Format = (mode == 0) ? DXGI_FORMAT_NV12
                            : ((plane == 0) ? DXGI_FORMAT_R8_UNORM : DXGI_FORMAT_R8G8_UNORM);
    // Planes are addressable only on single-slice textures; see the file header comment.
    sd.Texture2DArray.FirstArraySlice =
        (td.ArraySize > 1) ? (UINT)(slice * 2 + plane) : (UINT)plane;
    HRESULT hr = gpu_->dev()->CreateShaderResourceView(tex, &sd, out);
    if (FAILED(hr)) {
        LOGW("CreateShaderResourceView(mode=%d plane=%d slice=%d first=%u fmt=%d) failed: %s "
             "[tex %ux%u array=%u bind=0x%X]",
             mode, plane, slice, sd.Texture2DArray.FirstArraySlice, (int)sd.Format,
             HrText(hr).c_str(), td.Width, td.Height, td.ArraySize, td.BindFlags);
        return false;
    }
    return true;
}

bool Renderer::EnsureVideoProcessor(int vw, int vh, std::string* err) {
    if (!videoDev_ || !videoCtx_) {
        *err = "video processor unavailable on this device";
        return false;
    }
    if (vp_ && vw == convW_ && vh == convH_) return true;

    DestroyVideoProcessor();
    convW_ = vw;
    convH_ = vh;

    D3D11_VIDEO_PROCESSOR_CONTENT_DESC cd{};
    cd.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    cd.InputWidth = vw;
    cd.InputHeight = vh;
    cd.OutputWidth = vw;
    cd.OutputHeight = vh;
    cd.Usage = D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;
    HRESULT hr = videoDev_->CreateVideoProcessorEnumerator(&cd, &vpEnum_);
    if (FAILED(hr) || !vpEnum_) {
        *err = "CreateVideoProcessorEnumerator failed: " + HrText(hr);
        LOGE("%s", err->c_str());
        return false;
    }
    hr = videoDev_->CreateVideoProcessor(vpEnum_, 0, &vp_);
    if (FAILED(hr) || !vp_) {
        *err = "CreateVideoProcessor failed: " + HrText(hr);
        LOGE("%s", err->c_str());
        return false;
    }
    for (int i = 0; i < 2; ++i) {
        D3D11_TEXTURE2D_DESC td{};
        td.Width = vw;
        td.Height = vh;
        td.MipLevels = 1;
        td.ArraySize = 1;
        td.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        td.SampleDesc.Count = 1;
        td.Usage = D3D11_USAGE_DEFAULT;
        td.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        hr = gpu_->dev()->CreateTexture2D(&td, nullptr, &convTex_[i]);
        if (FAILED(hr)) {
            *err = "CreateTexture2D(conv) failed: " + HrText(hr);
            return false;
        }
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC ovd{};
        ovd.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;
        ovd.Texture2D.MipSlice = 0;
        hr = videoDev_->CreateVideoProcessorOutputView(convTex_[i], vpEnum_, &ovd, &convOut_[i]);
        if (FAILED(hr)) {
            *err = "CreateVideoProcessorOutputView failed: " + HrText(hr);
            return false;
        }
        D3D11_SHADER_RESOURCE_VIEW_DESC sd{};
        sd.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        sd.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
        sd.Texture2D.MipLevels = 1;
        hr = gpu_->dev()->CreateShaderResourceView(convTex_[i], &sd, &convSrv_[i]);
        if (FAILED(hr)) {
            *err = "CreateShaderResourceView(conv) failed: " + HrText(hr);
            return false;
        }
    }
    videoCtx_->VideoProcessorSetStreamFrameFormat(vp_, 0, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
    videoCtx_->VideoProcessorSetStreamAutoProcessingMode(vp_, 0, FALSE);

    D3D11_VIDEO_PROCESSOR_COLOR_SPACE outCs{};
    outCs.Usage = 0;
    outCs.RGB_Range = 0;        // full range output
    outCs.YCbCr_Matrix = 0;
    outCs.Nominal_Range = D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255;
    videoCtx_->VideoProcessorSetOutputColorSpace(vp_, &outCs);

    RECT full{0, 0, vw, vh};
    videoCtx_->VideoProcessorSetStreamSourceRect(vp_, 0, TRUE, &full);
    videoCtx_->VideoProcessorSetStreamDestRect(vp_, 0, TRUE, &full);
    videoCtx_->VideoProcessorSetOutputTargetRect(vp_, TRUE, &full);

    if (!vpLogged_) {
        vpLogged_ = true;
        LOGI("video processor conversion ready: NV12 %dx%d -> BGRA (video engine, no CPU copy)",
             vw, vh);
    }
    return true;
}

bool Renderer::ConvertToBgra(ID3D11Texture2D* tex, int slice, int vw, int vh,
                             const ColorParams& cp, ID3D11ShaderResourceView** out,
                             std::string* err) {
    if (!EnsureVideoProcessor(vw, vh, err)) return false;

    // Tell the driver the source colour space so BT.601/709 and full/limited range convert
    // correctly (the driver's video engine owns this conversion, not our shader).
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE inCs{};
    inCs.Usage = 0;
    inCs.RGB_Range = 0;
    inCs.YCbCr_Matrix = cp.bt709 ? 1 : 0;
    inCs.Nominal_Range = cp.fullRange ? D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255
                                      : D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235;
    videoCtx_->VideoProcessorSetStreamColorSpace(vp_, 0, &inCs);

    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC ivd{};
    ivd.FourCC = 0;
    ivd.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
    ivd.Texture2D.MipSlice = 0;
    ivd.Texture2D.ArraySlice = (UINT)slice;
    ID3D11VideoProcessorInputView* inView = nullptr;
    HRESULT hr = videoDev_->CreateVideoProcessorInputView(tex, vpEnum_, &ivd, &inView);
    if (FAILED(hr) || !inView) {
        *err = "CreateVideoProcessorInputView failed: " + HrText(hr);
        LOGE("%s", err->c_str());
        return false;
    }

    D3D11_VIDEO_PROCESSOR_STREAM st{};
    st.Enable = TRUE;
    st.OutputIndex = 0;
    st.InputFrameOrField = 0;
    st.PastFrames = 0;
    st.FutureFrames = 0;
    st.pInputSurface = inView;

    const int idx = convIdx_;
    hr = videoCtx_->VideoProcessorBlt(vp_, convOut_[idx], 0, 1, &st);
    inView->Release();
    if (FAILED(hr)) {
        *err = "VideoProcessorBlt failed: " + HrText(hr);
        LOGE("%s", err->c_str());
        return false;
    }
    convIdx_ = (convIdx_ + 1) & 1;
    lastConvIdx_ = idx;
    *out = convSrv_[idx];
    return true;
}

bool Renderer::SampleConv(uint8_t out[64]) {
    if (!useVideoProcessor_ || lastConvIdx_ < 0 || !convTex_[lastConvIdx_]) return false;

    D3D11_TEXTURE2D_DESC td{};
    convTex_[lastConvIdx_]->GetDesc(&td);
    if (!hashStaging_) {
        D3D11_TEXTURE2D_DESC sd = td;
        sd.Usage = D3D11_USAGE_STAGING;
        sd.BindFlags = 0;
        sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        sd.MiscFlags = 0;
        sd.ArraySize = 1;
        sd.MipLevels = 1;
        if (FAILED(gpu_->dev()->CreateTexture2D(&sd, nullptr, &hashStaging_))) {
            hashStaging_ = nullptr;
            return false;
        }
    }
    gpu_->ctx()->CopyResource(hashStaging_, convTex_[lastConvIdx_]);
    D3D11_MAPPED_SUBRESOURCE ms{};
    if (FAILED(gpu_->ctx()->Map(hashStaging_, 0, D3D11_MAP_READ, 0, &ms))) return false;

    // 8x8 grid of block means: 16 samples per axis per block, so ~1024 reads per block at most and
    // the answer does not move when the encoder re-quantizes the same picture.
    const unsigned char* base = (const unsigned char*)ms.pData;
    for (int by = 0; by < 8; ++by) {
        for (int bx = 0; bx < 8; ++bx) {
            const unsigned y0 = (unsigned)td.Height * by / 8, y1 = (unsigned)td.Height * (by + 1) / 8;
            const unsigned x0 = (unsigned)td.Width * bx / 8;
            const unsigned x1 = (unsigned)td.Width * (bx + 1) / 8;
            const unsigned stepY = std::max(1u, (y1 - y0) / 16), stepX = std::max(1u, (x1 - x0) / 16);
            unsigned long long sum = 0;
            unsigned n = 0;
            for (unsigned y = y0; y < y1; y += stepY) {
                const unsigned char* row = base + (size_t)y * ms.RowPitch;
                for (unsigned x = x0; x < x1; x += stepX) {
                    const unsigned char* px = row + (size_t)x * 4;   // BGRA
                    sum += (unsigned)(px[2] * 77 + px[1] * 150 + px[0] * 29) >> 8;   // luma
                    ++n;
                }
            }
            out[by * 8 + bx] = n ? (uint8_t)(sum / n) : 0;
        }
    }
    gpu_->ctx()->Unmap(hashStaging_, 0);
    return true;
}

bool Renderer::DumpConvBmp(const char* path, std::string* err) {
    err->clear();
    if (!useVideoProcessor_ || lastConvIdx_ < 0 || !convTex_[lastConvIdx_]) {
        *err = "nothing to dump (video processor path is not active)";
        return false;
    }
    return DumpTexBmp(convTex_[lastConvIdx_], "conv", path, err);
}

bool Renderer::DumpBackBmp(const char* path, std::string* err) {
    err->clear();
    if (!swap_) {
        *err = "no swapchain";
        return false;
    }
    ID3D11Texture2D* bb = nullptr;
    HRESULT hr = swap_->GetBuffer(0, IID_PPV_ARGS(&bb));
    if (FAILED(hr) || !bb) {
        *err = "GetBuffer(0) for dump failed: " + HrText(hr);
        return false;
    }
    // Unbind so the copy is not a write hazard against a resource still bound as a target.
    gpu_->ctx()->OMSetRenderTargets(0, nullptr, nullptr);
    const bool ok = DumpTexBmp(bb, "backbuffer", path, err);
    bb->Release();
    return ok;
}

bool Renderer::DumpTexBmp(ID3D11Texture2D* src, const char* label, const char* path,
                          std::string* err) {
    D3D11_TEXTURE2D_DESC td{};
    src->GetDesc(&td);

    D3D11_TEXTURE2D_DESC sd = td;
    sd.Usage = D3D11_USAGE_STAGING;
    sd.BindFlags = 0;
    sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    sd.MiscFlags = 0;
    sd.ArraySize = 1;
    sd.MipLevels = 1;
    ID3D11Texture2D* staging = nullptr;
    HRESULT hr = gpu_->dev()->CreateTexture2D(&sd, nullptr, &staging);
    if (FAILED(hr)) {
        *err = "staging texture failed: " + HrText(hr);
        return false;
    }
    gpu_->ctx()->CopyResource(staging, src);
    D3D11_MAPPED_SUBRESOURCE ms{};
    hr = gpu_->ctx()->Map(staging, 0, D3D11_MAP_READ, 0, &ms);
    if (FAILED(hr)) {
        staging->Release();
        *err = "map staging failed: " + HrText(hr);
        return false;
    }

    const int w = (int)td.Width, h = (int)td.Height;
    // quick numeric check so the log carries proof even without opening the file
    unsigned long long sum = 0, nonzero = 0;
    int mn = 255, mx = 0;
    for (int y = 0; y < h; y += 8) {
        const unsigned char* row = (const unsigned char*)ms.pData + (size_t)y * ms.RowPitch;
        for (int x = 0; x < w * 4; x += 4 * 8) {
            unsigned char b = row[x], g = row[x + 1], r = row[x + 2];
            int lum = (r * 30 + g * 59 + b * 11) / 100;
            sum += (unsigned long long)lum;
            ++nonzero;
            if (lum < mn) mn = lum;
            if (lum > mx) mx = lum;
        }
    }
    LOGI("dump[%s] %dx%d: luma mean=%.1f min=%d max=%d samples=%llu", label, w, h,
         nonzero ? (double)sum / (double)nonzero : 0.0, mn, mx, nonzero);

    // 32-bit BGRA BMP, top-down (negative height)
    FILE* f = fopen(path, "wb");
    if (!f) {
        gpu_->ctx()->Unmap(staging, 0);
        staging->Release();
        *err = std::string("cannot open ") + path;
        return false;
    }
    // 32-bit BGRA BMP, top-down (negative height), header must be exactly 54 bytes
#pragma pack(push, 1)
    struct BMPHdr {
        unsigned short bfType;
        unsigned int bfSize;
        unsigned short r1, r2;
        unsigned int off;
        unsigned int biSize;
        int biWidth, biHeight;
        unsigned short planes, bpp;
        unsigned int comp, imgSize;
        int xppm, yppm;
        unsigned int clrUsed, clrImp;
    };
#pragma pack(pop)
    static_assert(sizeof(BMPHdr) == 54, "bmp header must be 54 bytes");
    BMPHdr bmp{};
    bmp.bfType = 0x4D42;
    bmp.off = 54;
    bmp.biSize = 40;
    bmp.biWidth = w;
    bmp.biHeight = -h;
    bmp.planes = 1;
    bmp.bpp = 32;
    bmp.imgSize = (unsigned int)(w * h * 4);
    bmp.bfSize = 54 + bmp.imgSize;
    fwrite(&bmp, sizeof(bmp), 1, f);
    for (int y = 0; y < h; ++y) {
        const unsigned char* row = (const unsigned char*)ms.pData + (size_t)y * ms.RowPitch;
        fwrite(row, (size_t)w * 4, 1, f);
    }
    fclose(f);
    gpu_->ctx()->Unmap(staging, 0);
    staging->Release();
    return true;
}

bool Renderer::GetFrameMap(FrameMap* out) const {
    std::lock_guard<std::mutex> g(mapMu_);
    if (out) *out = map_;
    return map_.valid();
}

void Renderer::DrawQuad(ID3D11ShaderResourceView* srv0, ID3D11ShaderResourceView* srv1,
                        bool bgraPath, int videoW, int videoH, const ColorParams& cp,
                        float uvMaxX, float uvMaxY) {
    auto* ctx = gpu_->ctx();
    float clear[4] = {0.f, 0.f, 0.f, 1.f};
    ctx->ClearRenderTargetView(rtv_, clear);

    float sx = (float)bufW_ / (float)videoW;
    float sy = (float)bufH_ / (float)videoH;
    float s = (sx < sy) ? sx : sy;
    // 0.3-07「实际大小」：1:1 像素，不缩放。画面比区域大时居中裁掉（rx/ry 为负 = 左右上下各切掉一截）。
    if (scaleActual_) s = 1.0f;
    float rw = (float)videoW * s;
    float rh = (float)videoH * s;
    float rx = ((float)bufW_ - rw) * 0.5f;
    float ry = ((float)bufH_ - rh) * 0.5f;
    rx = (float)(int)rx;
    ry = (float)(int)ry;
    rw = (float)(int)(rw + 0.5f);
    rh = (float)(int)(rh + 0.5f);

    // 画幅映射：几何算错（拉伸/裁切）时这行是唯一可直接对账的证据，变化时才打。
    {
        static float last[6] = {-1.f, -1.f, -1.f, -1.f, -1.f, -1.f};
        if (rx != last[0] || ry != last[1] || rw != last[2] || rh != last[3] ||
            (float)videoW != last[4] || (float)videoH != last[5]) {
            last[0] = rx; last[1] = ry; last[2] = rw; last[3] = rh;
            last[4] = (float)videoW; last[5] = (float)videoH;
            LOGI("画幅映射: 缓冲 %ux%u 视频 %dx%d -> 矩形 %.0f,%.0f %.0fx%.0f（等比系数 %.4f）",
                 bufW_, bufH_, videoW, videoH, rx, ry, rw, rh, s);
            // T07: 同一份几何交给输入线程反算（黑边判定 + 归一化），不再有第二套坐标数学。
            std::lock_guard<std::mutex> g(mapMu_);
            map_.bufW = (int)bufW_;
            map_.bufH = (int)bufH_;
            map_.frameW = videoW;
            map_.frameH = videoH;
            map_.rx = (int)rx;
            map_.ry = (int)ry;
            map_.rw = (int)rw;
            map_.rh = (int)rh;
        }
    }

    ParamsBuf pb{};
    pb.rect[0] = rx;
    pb.rect[1] = ry;
    pb.rect[2] = rw;
    pb.rect[3] = rh;
    pb.screen[0] = (float)bufW_;
    pb.screen[1] = (float)bufH_;
    pb.yuvA[0] = cp.yScale;
    pb.yuvA[1] = cp.yBias;
    pb.yuvA[2] = cp.cScale;
    pb.yuvA[3] = cp.cBias;
    pb.yuvM[0] = cp.rv;
    pb.yuvM[1] = cp.gu;
    pb.yuvM[2] = cp.gv;
    pb.yuvM[3] = cp.bu;
    pb.uvMax[0] = uvMaxX;
    pb.uvMax[1] = uvMaxY;

    D3D11_MAPPED_SUBRESOURCE ms{};
    if (SUCCEEDED(ctx->Map(cb_, 0, D3D11_MAP_WRITE_DISCARD, 0, &ms))) {
        memcpy(ms.pData, &pb, sizeof(pb));
        ctx->Unmap(cb_, 0);
    }

    D3D11_VIEWPORT vp{};
    vp.Width = (float)bufW_;
    vp.Height = (float)bufH_;
    vp.MaxDepth = 1.f;
    ctx->RSSetViewports(1, &vp);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->OMSetRenderTargets(1, &rtv_, nullptr);
    ctx->VSSetShader(vs_, nullptr, 0);
    ctx->PSSetShader(bgraPath ? psBgra_ : psYuv_, nullptr, 0);
    // The parameters drive the vertex shader too (rect + screen size). Binding them only to the
    // pixel stage left screenPx at 0 in the VS, so every vertex became NaN and nothing drew.
    ctx->VSSetConstantBuffers(0, 1, &cb_);
    ctx->PSSetConstantBuffers(0, 1, &cb_);
    if (bgraPath) {
        ctx->PSSetShaderResources(2, 1, &srv0);
    } else {
        ctx->PSSetShaderResources(0, 1, &srv0);
        if (srv1) ctx->PSSetShaderResources(1, 1, &srv1);
    }
    ctx->PSSetSamplers(0, 1, &samp_);
    ctx->Draw(6, 0);
    ID3D11ShaderResourceView* none[3] = {nullptr, nullptr, nullptr};
    ctx->PSSetShaderResources(0, 3, none);
}

bool Renderer::Render(ID3D11Texture2D* tex, int arraySlice, int videoW, int videoH,
                      const ColorParams& cp, std::string* err) {
    err->clear();
    if (!rtv_ || !swap_) {
        *err = "renderer has no swapchain";
        return false;
    }
    if (!tex || videoW <= 0 || videoH <= 0) {
        *err = "no texture";
        return false;
    }

    /* 0.3-04：软件解码后端已经把帧转成 BGRA 上传，约定的切片号是 -2。
       这条分支只负责把 BGRA 纹理直接画出来，不参与任何 NV12/视频处理器逻辑。 */
    if (arraySlice == -2) {
        D3D11_TEXTURE2D_DESC td{};
        tex->GetDesc(&td);
        D3D11_SHADER_RESOURCE_VIEW_DESC sd{};
        sd.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
        sd.Texture2D.MostDetailedMip = 0;
        sd.Texture2D.MipLevels = 1;
        sd.Format = td.Format;
        ID3D11ShaderResourceView* srv = nullptr;
        if (FAILED(gpu_->dev()->CreateShaderResourceView(tex, &sd, &srv))) {
            *err = "SRV creation failed for a software (BGRA) frame";
            return false;
        }
        DrawQuad(srv, nullptr, true, videoW, videoH, cp, 1.0f, 1.0f);
        srv->Release();
        return true;
    }

    if (useVideoProcessor_) {
        ID3D11ShaderResourceView* srv = nullptr;
        if (!ConvertToBgra(tex, arraySlice, videoW, videoH, cp, &srv, err)) return false;
        DrawQuad(srv, nullptr, true, videoW, videoH, cp, 1.0f, 1.0f);
        return true;
    }

    ID3D11ShaderResourceView* srvY = nullptr;
    ID3D11ShaderResourceView* srvUV = nullptr;
    if (srvMode_ < 0) {
        bool ok = MakeSRV(tex, 0, arraySlice, 0, &srvY) && MakeSRV(tex, 1, arraySlice, 0, &srvUV);
        if (ok) {
            srvMode_ = 0;
            srvModeName_ = "NV12 plane views (zero-copy)";
        } else {
            if (srvY) { srvY->Release(); srvY = nullptr; }
            if (srvUV) { srvUV->Release(); srvUV = nullptr; }
            ok = MakeSRV(tex, 0, arraySlice, 1, &srvY) && MakeSRV(tex, 1, arraySlice, 1, &srvUV);
            if (ok) {
                srvMode_ = 1;
                srvModeName_ = "R8/R8G8 plane views (zero-copy)";
            } else {
                if (srvY) { srvY->Release(); srvY = nullptr; }
                if (srvUV) { srvUV->Release(); srvUV = nullptr; }
                LOGI("NV12 array texture cannot be sampled per plane; switching to the video "
                     "processor (hardware NV12->BGRA, no CPU copy)");
                useVideoProcessor_ = true;
                srvMode_ = -2;
                srvModeName_ = "video processor (NV12 -> BGRA)";
            }
        }
        if (!useVideoProcessor_) LOGI("frame path: %s", srvModeName_.c_str());
    } else if (srvMode_ == 0 || srvMode_ == 1) {
        const int mode = srvMode_;
        if (!MakeSRV(tex, 0, arraySlice, mode, &srvY) ||
            !MakeSRV(tex, 1, arraySlice, mode, &srvUV)) {
            if (srvY) { srvY->Release(); srvY = nullptr; }
            if (srvUV) { srvUV->Release(); srvUV = nullptr; }
            *err = "SRV creation failed for this frame";
            return false;
        }
    }

    if (useVideoProcessor_) {  // decided above on the very first frame
        ID3D11ShaderResourceView* srv = nullptr;
        if (!ConvertToBgra(tex, arraySlice, videoW, videoH, cp, &srv, err)) return false;
        DrawQuad(srv, nullptr, true, videoW, videoH, cp, 1.0f, 1.0f);
        return true;
    }

    // Coded padding (1088 rows for 1080p) must not be sampled.
    D3D11_TEXTURE2D_DESC td{};
    tex->GetDesc(&td);
    const float ux = (td.Width > 0) ? (std::min)(1.0f, (float)videoW / (float)td.Width) : 1.0f;
    const float uy = (td.Height > 0) ? (std::min)(1.0f, (float)videoH / (float)td.Height) : 1.0f;
    DrawQuad(srvY, srvUV, false, videoW, videoH, cp, ux, uy);
    if (srvY) srvY->Release();
    if (srvUV) srvUV->Release();
    return true;
}

HRESULT Renderer::Present() {
    if (!swap_) return E_FAIL;
    return swap_->Present(0, 0);
}

void Renderer::WaitForFrameSlot(unsigned timeoutMs) {
    if (waitable_) WaitForSingleObjectEx(waitable_, timeoutMs, FALSE);
}

}  // namespace sml
