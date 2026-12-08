// dumpscreen -- capture what is REALLY on the composited desktop, via DXGI Desktop Duplication.
//
// Why this exists: GDI (BitBlt / CopyFromScreen) silently returns black for DXGI flip-model
// surfaces and hardware overlay planes, so it cannot tell us whether a native render window is
// actually visible. Desktop Duplication reads the composed output instead, exactly what the
// user's eyes see.
//
// Usage: dumpscreen.exe --out shot.bmp [--rect x,y,w,h] [--adapter 0] [--wait 1000]
#include <d3d11.h>
#include <dxgi1_2.h>
#include <windows.h>
#include <wrl/client.h>

#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;

static bool WriteBmp(const char* path, const unsigned char* data, int w, int h, int pitch) {
    FILE* f = fopen(path, "wb");
    if (!f) return false;
#pragma pack(push, 1)
    struct Hdr {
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
    Hdr hdr{};
    hdr.bfType = 0x4D42;
    hdr.off = 54;
    hdr.biSize = 40;
    hdr.biWidth = w;
    hdr.biHeight = -h;  // top-down
    hdr.planes = 1;
    hdr.bpp = 32;
    hdr.comp = 0;
    hdr.imgSize = (unsigned int)(w * 4 * h);
    hdr.bfSize = 54 + hdr.imgSize;
    fwrite(&hdr, sizeof(hdr), 1, f);
    for (int y = 0; y < h; ++y) fwrite(data + (size_t)y * pitch, (size_t)w * 4, 1, f);
    fclose(f);
    return true;
}

int main(int argc, char** argv) {
    std::string out = "shot.bmp";
    int cropX = -1, cropY = 0, cropW = 0, cropH = 0;
    bool haveCrop = false;
    int waitMs = 800;
    int adapterIndex = 0;
    UINT outIdx = 0;
    for (int i = 1; i < argc; ++i) {
        const std::string a = argv[i];
        if (a == "--out" && i + 1 < argc) out = argv[++i];
        else if (a == "--wait" && i + 1 < argc) waitMs = atoi(argv[++i]);
        else if (a == "--adapter" && i + 1 < argc) adapterIndex = atoi(argv[++i]);
        else if (a == "--output" && i + 1 < argc) outIdx = (UINT)atoi(argv[++i]);
        else if (a == "--rect" && i + 1 < argc) {
            if (sscanf_s(argv[++i], "%d,%d,%d,%d", &cropX, &cropY, &cropW, &cropH) != 4) {
                printf("bad --rect, want x,y,w,h\n");
                return 1;
            }
            haveCrop = true;
        }
    }

    if (!SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) SetProcessDPIAware();

    ComPtr<IDXGIFactory1> factory;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) {
        printf("CreateDXGIFactory1 failed\n");
        return 1;
    }
    ComPtr<IDXGIAdapter1> adapter;
    if (FAILED(factory->EnumAdapters1((UINT)adapterIndex, &adapter))) {
        printf("no adapter %d\n", adapterIndex);
        return 1;
    }
    DXGI_ADAPTER_DESC1 ad{};
    adapter->GetDesc1(&ad);
    wprintf(L"adapter: %s\n", ad.Description);

    ComPtr<IDXGIOutput> output;
    if (FAILED(adapter->EnumOutputs(outIdx, &output))) {
        printf("no output on adapter %d\n", adapterIndex);
        return 1;
    }
    ComPtr<IDXGIOutput1> output1;
    if (FAILED(output.As(&output1))) {
        printf("output is not IDXGIOutput1 (desktop duplication unsupported)\n");
        return 1;
    }
    DXGI_OUTPUT_DESC od{};
    output->GetDesc(&od);
    wprintf(L"output %u: %s  (%ld,%ld)-(%ld,%ld)\n", outIdx, od.DeviceName,
            od.DesktopCoordinates.left,
            od.DesktopCoordinates.top, od.DesktopCoordinates.right, od.DesktopCoordinates.bottom);

    ComPtr<ID3D11Device> dev;
    ComPtr<ID3D11DeviceContext> ctx;
    D3D_FEATURE_LEVEL fl{};
    if (FAILED(D3D11CreateDevice(adapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, nullptr, 0,
                                 D3D11_SDK_VERSION, &dev, &fl, &ctx))) {
        printf("D3D11CreateDevice failed\n");
        return 1;
    }
    // the adapter we enumerated must back the device we duplicated from
    ComPtr<IDXGIOutput1> out2;
    ComPtr<IDXGIDevice> dxgiDev;
    if (FAILED(dev.As(&dxgiDev))) {
        printf("device is not an IDXGIDevice\n");
        return 1;
    }
    ComPtr<IDXGIAdapter> devAdapter;
    dxgiDev->GetAdapter(&devAdapter);
    ComPtr<IDXGIOutput> devOut;
    if (FAILED(devAdapter->EnumOutputs(outIdx, &devOut)) || FAILED(devOut.As(&out2))) {
        printf("device adapter has no output %u\n", outIdx);
        return 1;
    }

    ComPtr<IDXGIOutputDuplication> dup;
    HRESULT hr = out2->DuplicateOutput(dev.Get(), &dup);
    if (FAILED(hr)) {
        printf("DuplicateOutput failed: 0x%08lX\n", (unsigned long)hr);
        return 1;
    }

    DXGI_OUTDUPL_DESC dd{};
    dup->GetDesc(&dd);
    printf("duplication: %ux%u\n", dd.ModeDesc.Width, dd.ModeDesc.Height);

    // give the desktop a moment to produce a new frame
    Sleep(waitMs);

    ComPtr<IDXGIResource> res;
    DXGI_OUTDUPL_FRAME_INFO fi{};
    hr = dup->AcquireNextFrame(2000, &fi, &res);
    if (FAILED(hr)) {
        printf("AcquireNextFrame failed: 0x%08lX\n", (unsigned long)hr);
        return 1;
    }
    ComPtr<ID3D11Texture2D> tex;
    if (FAILED(res.As(&tex))) {
        dup->ReleaseFrame();
        printf("frame is not a texture\n");
        return 1;
    }
    D3D11_TEXTURE2D_DESC td{};
    tex->GetDesc(&td);
    printf("frame: %ux%u fmt=%u\n", td.Width, td.Height, (unsigned)td.Format);

    D3D11_TEXTURE2D_DESC sd = td;
    sd.Usage = D3D11_USAGE_STAGING;
    sd.BindFlags = 0;
    sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    sd.MiscFlags = 0;
    ComPtr<ID3D11Texture2D> staging;
    if (FAILED(dev->CreateTexture2D(&sd, nullptr, &staging))) {
        dup->ReleaseFrame();
        printf("staging texture failed\n");
        return 1;
    }
    ctx->CopyResource(staging.Get(), tex.Get());
    dup->ReleaseFrame();

    D3D11_MAPPED_SUBRESOURCE ms{};
    if (FAILED(ctx->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &ms))) {
        printf("map failed\n");
        return 1;
    }

    // crop in output-local coordinates
    int x0 = 0, y0 = 0, w = (int)td.Width, h = (int)td.Height;
    if (haveCrop && cropW > 0 && cropH > 0) {
        x0 = cropX - od.DesktopCoordinates.left;
        y0 = cropY - od.DesktopCoordinates.top;
        w = cropW;
        h = cropH;
        if (x0 < 0) { w += x0; x0 = 0; }
        if (y0 < 0) { h += y0; y0 = 0; }
        if (x0 + w > (int)td.Width) w = (int)td.Width - x0;
        if (y0 + h > (int)td.Height) h = (int)td.Height - y0;
        // A rect that misses the output entirely would otherwise give a negative size and blow up
        // the buffer below. Output-local coords are computed from --rect (desktop coords).
        if (x0 >= (int)td.Width || y0 >= (int)td.Height || w <= 0 || h <= 0) {
            printf("crop is outside this output (output spans %ld,%ld-%ld,%ld)\n",
                   od.DesktopCoordinates.left, od.DesktopCoordinates.top,
                   od.DesktopCoordinates.right, od.DesktopCoordinates.bottom);
            return 1;
        }
        printf("crop in output coords: %d,%d %dx%d\n", x0, y0, w, h);
    }

    std::vector<unsigned char> buf((size_t)w * 4 * h);
    for (int y = 0; y < h; ++y) {
        memcpy(buf.data() + (size_t)y * w * 4,
               (const unsigned char*)ms.pData + (size_t)(y0 + y) * ms.RowPitch + (size_t)x0 * 4,
               (size_t)w * 4);
    }
    ctx->Unmap(staging.Get(), 0);

    if (!WriteBmp(out.c_str(), buf.data(), w, h, w * 4)) {
        printf("cannot write %s\n", out.c_str());
        return 1;
    }
    printf("saved %s (%dx%d)\n", out.c_str(), w, h);
    return 0;
}
