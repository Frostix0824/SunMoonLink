#include "sml_gpu.h"

#include "sml_log.h"

#include <cwctype>
#include <d3d10.h>
#include <vector>

namespace sml {

std::string Utf8FromWide(const std::wstring& w) {
    if (w.empty()) return std::string();
    std::string out;
    out.resize(WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), nullptr, 0, nullptr, nullptr));
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), &out[0], (int)out.size(), nullptr, nullptr);
    return out;
}

HMONITOR Gpu::MonitorForWindow(HWND hwnd) {
    return MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
}

void Gpu::Release() {
    if (adapter_) { adapter_->Release(); adapter_ = nullptr; }
    if (ctx_) { ctx_->Release(); ctx_ = nullptr; }
    if (dev_) { dev_->Release(); dev_ = nullptr; }
    if (factory_) { factory_->Release(); factory_ = nullptr; }
}

void Gpu::Destroy() {
    Release();
    name_.clear();
    luid_ = LUID{};
}

bool Gpu::AdapterDrivesMonitor(IDXGIFactory2* f, const LUID& luid, HMONITOR mon) {
    if (!f) return false;
    for (unsigned i = 0;; ++i) {
        IDXGIAdapter1* a = nullptr;
        if (f->EnumAdapters1(i, &a) != S_OK || !a) break;
        DXGI_ADAPTER_DESC1 ad{};
        bool match = false;
        if (a->GetDesc1(&ad) == S_OK &&
            ad.AdapterLuid.LowPart == luid.LowPart && ad.AdapterLuid.HighPart == luid.HighPart) {
            for (unsigned j = 0;; ++j) {
                IDXGIOutput* o = nullptr;
                if (a->EnumOutputs(j, &o) != S_OK || !o) break;
                DXGI_OUTPUT_DESC od{};
                if (o->GetDesc(&od) == S_OK && od.Monitor == mon) match = true;
                o->Release();
                if (match) break;
            }
        }
        a->Release();
        if (match) return true;
    }
    return false;
}

void Gpu::LogAdapterTable(IDXGIFactory2* f) {
    if (!f) return;
    LOGI("---- DXGI adapters ----");
    for (unsigned i = 0;; ++i) {
        IDXGIAdapter1* a = nullptr;
        if (f->EnumAdapters1(i, &a) != S_OK || !a) break;
        DXGI_ADAPTER_DESC1 ad{};
        if (a->GetDesc1(&ad) == S_OK) {
            LOGI("adapter[%u] \"%s\" vendor=0x%04X device=0x%04X vram=%uMB luid=%08lX:%08lX flags=0x%X",
                 i, Utf8FromWide(ad.Description).c_str(), ad.VendorId, ad.DeviceId,
                 (unsigned)(ad.DedicatedVideoMemory / (1024 * 1024)),
                 (unsigned long)ad.AdapterLuid.HighPart, (unsigned long)ad.AdapterLuid.LowPart,
                 ad.Flags);
            unsigned outCount = 0;
            for (unsigned j = 0;; ++j) {
                IDXGIOutput* o = nullptr;
                if (a->EnumOutputs(j, &o) != S_OK || !o) break;
                DXGI_OUTPUT_DESC od{};
                if (o->GetDesc(&od) == S_OK) {
                    LOGI("    output[%u] \"%s\" monitor=0x%p rect=(%ld,%ld)-(%ld,%ld) attached=%d",
                         j, Utf8FromWide(od.DeviceName).c_str(), (void*)od.Monitor,
                         od.DesktopCoordinates.left, od.DesktopCoordinates.top,
                         od.DesktopCoordinates.right, od.DesktopCoordinates.bottom,
                         (int)od.AttachedToDesktop);
                }
                o->Release();
                ++outCount;
            }
            if (!outCount) LOGI("    (no outputs: not driving a display)");
        }
        a->Release();
    }
    LOGI("---- end adapters ----");
}

bool Gpu::Create(HMONITOR monitor, const std::wstring& adapterFilter, std::string* err) {
    Release();
    *err = "";

    // Factory2 gives us CreateSwapChainForHwnd with the flip-model desc we need.
    IDXGIFactory2* f2 = nullptr;
    if (CreateDXGIFactory1(IID_PPV_ARGS(&f2)) != S_OK || !f2) {
        *err = "CreateDXGIFactory1 failed";
        LOGE("%s", err->c_str());
        return false;
    }

    LogAdapterTable(f2);

    // 1) explicit override by name fragment
    IDXGIAdapter1* chosen = nullptr;
    if (!adapterFilter.empty()) {
        for (unsigned i = 0;; ++i) {
            IDXGIAdapter1* a = nullptr;
            if (f2->EnumAdapters1(i, &a) != S_OK || !a) break;
            DXGI_ADAPTER_DESC1 ad{};
            if (a->GetDesc1(&ad) == S_OK) {
                std::wstring an = ad.Description;
                for (auto& c : an) c = (wchar_t)towlower(c);
                if (an.find(adapterFilter) != std::wstring::npos) { chosen = a; break; }
            }
            a->Release();
        }
        if (chosen) LOGI("adapter override \"%s\" matched", Utf8FromWide(adapterFilter).c_str());
    }

    // 2) the adapter that owns the monitor the window is on
    if (!chosen && monitor) {
        for (unsigned i = 0; !chosen; ++i) {
            IDXGIAdapter1* a = nullptr;
            if (f2->EnumAdapters1(i, &a) != S_OK || !a) break;
            bool match = false;
            for (unsigned j = 0;; ++j) {
                IDXGIOutput* o = nullptr;
                if (a->EnumOutputs(j, &o) != S_OK || !o) break;
                DXGI_OUTPUT_DESC od{};
                if (o->GetDesc(&od) == S_OK && od.Monitor == monitor) match = true;
                o->Release();
                if (match) break;
            }
            if (match) { chosen = a; break; }
            a->Release();
        }
        if (chosen) LOGI("monitor 0x%p is driven by the selected adapter", (void*)monitor);
        else LOGW("no adapter owns monitor 0x%p (virtual/indirect display?), falling back", (void*)monitor);
    }

    // 3) fallback: first adapter with an attached output, else adapter 0
    if (!chosen) {
        for (unsigned i = 0;; ++i) {
            IDXGIAdapter1* a = nullptr;
            if (f2->EnumAdapters1(i, &a) != S_OK || !a) break;
            IDXGIOutput* o = nullptr;
            bool hasOutput = (a->EnumOutputs(0, &o) == S_OK && o);
            if (o) o->Release();
            if (hasOutput) { chosen = a; break; }
            a->Release();
        }
        if (chosen) LOGW("fallback: first adapter that has an output");
    }
    if (!chosen) {
        f2->EnumAdapters1(0, &chosen);
        if (chosen) LOGW("fallback: adapter 0");
    }
    if (!chosen) {
        f2->Release();
        *err = "no DXGI adapter available";
        LOGE("%s", err->c_str());
        return false;
    }

    DXGI_ADAPTER_DESC1 desc{};
    chosen->GetDesc1(&desc);
    name_ = Utf8FromWide(desc.Description);
    luid_ = desc.AdapterLuid;
    vendorId_ = desc.VendorId;
    vramMb_ = (unsigned)(desc.DedicatedVideoMemory / (1024 * 1024));
    adapter_ = chosen;

    D3D_FEATURE_LEVEL levels[] = {D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0};
    UINT flags = D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT;
    HRESULT hr = D3D11CreateDevice(adapter_, D3D_DRIVER_TYPE_UNKNOWN, nullptr, flags, levels,
                                   (UINT)(sizeof(levels) / sizeof(levels[0])), D3D11_SDK_VERSION,
                                   &dev_, nullptr, &ctx_);
    if (FAILED(hr)) {
        LOGW("D3D11CreateDevice with VIDEO_SUPPORT failed: %s; retrying without it",
             HrText(hr).c_str());
        flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
        hr = D3D11CreateDevice(adapter_, D3D_DRIVER_TYPE_UNKNOWN, nullptr, flags, levels,
                               (UINT)(sizeof(levels) / sizeof(levels[0])), D3D11_SDK_VERSION,
                               &dev_, nullptr, &ctx_);
    }
    if (FAILED(hr) || !dev_ || !ctx_) {
        *err = "D3D11CreateDevice failed: " + HrText(hr);
        LOGE("%s (adapter \"%s\")", err->c_str(), name_.c_str());
        Release();
        return false;
    }

    // FFmpeg's D3D11VA decoder touches the immediate context from its own thread.
    ID3D10Multithread* mt = nullptr;
    if (SUCCEEDED(ctx_->QueryInterface(__uuidof(ID3D10Multithread), (void**)&mt)) && mt) {
        mt->SetMultithreadProtected(TRUE);
        mt->Release();
        LOGI("device: multithread protection ON (required by FFmpeg d3d11va)");
    } else {
        LOGW("device: ID3D10Multithread unavailable; hardware decode may be unstable");
    }

    LOGI("selected adapter: \"%s\" vendor=0x%04X vram=%uMB luid=%08lX:%08lX",
         name_.c_str(), vendorId_, vramMb_, (unsigned long)luid_.HighPart,
         (unsigned long)luid_.LowPart);

    if (factory_) factory_->Release();
    factory_ = f2;  // keep it, swapchain creation needs it
    return true;
}

bool Gpu::Lost(std::string* reason) const {
    if (!dev_) { if (reason) *reason = "no device"; return true; }
    HRESULT hr = dev_->GetDeviceRemovedReason();
    if (hr == S_OK) { if (reason) reason->clear(); return false; }
    if (reason) *reason = HrText(hr);
    return true;
}

}  // namespace sml
