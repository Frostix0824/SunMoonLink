// D3D11 device ownership + adapter selection.
//
// Trap this module exists for: picking the wrong adapter. We must use the adapter that
// actually drives the monitor the window is on; a software/virtual adapter decodes nothing
// (or decodes on the CPU) and presenting from a different adapter costs a copy.
#pragma once

#include <d3d11.h>
#include <dxgi1_6.h>
#include <string>
#include <windows.h>

namespace sml {

std::string Utf8FromWide(const std::wstring& w);

class Gpu {
public:
    ~Gpu() { Destroy(); }

    // Creates factory + picks adapter + creates device. monitor may be null.
    bool Create(HMONITOR monitor, const std::wstring& adapterFilter, std::string* err);
    void Destroy();

    // True when the device is gone (TDR, driver update, GPU switch). Fills reason text.
    bool Lost(std::string* reason) const;

    ID3D11Device* dev() const { return dev_; }
    ID3D11DeviceContext* ctx() const { return ctx_; }
    IDXGIFactory2* factory() const { return factory_; }
    IDXGIAdapter1* adapter() const { return adapter_; }
    const std::string& adapterName() const { return name_; }
    const LUID& luid() const { return luid_; }
    unsigned vendorId() const { return vendorId_; }
    unsigned dedicatedVramMb() const { return vramMb_; }

    static HMONITOR MonitorForWindow(HWND hwnd);
    static bool AdapterDrivesMonitor(IDXGIFactory2* f, const LUID& luid, HMONITOR mon);
    static void LogAdapterTable(IDXGIFactory2* f);

private:
    void Release();
    ID3D11Device* dev_ = nullptr;
    ID3D11DeviceContext* ctx_ = nullptr;
    IDXGIFactory2* factory_ = nullptr;
    IDXGIAdapter1* adapter_ = nullptr;
    std::string name_;
    LUID luid_{};
    unsigned vendorId_ = 0;
    unsigned vramMb_ = 0;
};

}  // namespace sml
