// smlrender -- phase B: the same D3D11VA decode + flip-model present path, but pinned on top
// of a slot inside somebody else's window (the Electron shell).
//
// Usage: smlrender.exe --child-of 0x000A1234 [--slot-rect x,y,w,h] --file test.h264
//                      [--mode overlay|child] [--loop] [--fps N] [--adapter x] [--log path]
//
// Why "overlay" is the default: a WS_CHILD native window does NOT work inside an Electron
// window. Chromium's top-level window is WS_EX_NOREDIRECTIONBITMAP and composited by
// DirectComposition, so a native child has no redirection surface to paint into and is
// completely covered (verified with a plain GDI child window, which is equally invisible).
// The working trick is a borderless, owned, top-level window with WS_EX_NOACTIVATE +
// WS_EX_TRANSPARENT, glued to the slot's screen rect every frame, hidden with the host.
// --mode child keeps the WS_CHILD path for platforms/others where it is still usable.
//
// Owns no UI of its own. Exits when the stdin pipe closes (parent died).
//
// stdin commands (one per line, ASCII):
//   rect <x> <y> <w> <h>   slot inside the host client area (physical pixels)
//   quit                   ask the renderer to exit
#include <windows.h>
#include <dwmapi.h>

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>
#include <thread>

#include "sml_log.h"
#include "sml_player.h"

static sml::Player* g_player = nullptr;
static std::atomic<bool> g_readerDone{false};

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
        case WM_ERASEBKGND:
            return 1;  // we own every pixel
        case WM_SIZE:
            if (g_player) g_player->OnResize();
            return 0;
        case WM_WINDOWPOSCHANGED:
            if (g_player) g_player->OnPositionChange();
            break;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

static void Usage() {
    printf(
        "smlrender - D3D11VA player pinned onto a slot of another window (T04 phase B)\n"
        "  --child-of <hex>   host window handle, e.g. 0x000A1234 (required)\n"
        "  --slot-rect x,y,w,h  target area inside the host client area (physical px)\n"
        "  --mode overlay|child  default overlay (borderless owned window above the host);\n"
        "                     'child' = WS_CHILD, invisible inside Chromium/Electron windows\n"
        "  --file <path>      .h264 Annex-B stream (required)\n"
        "  --loop             restart the file at EOF\n"
        "  --fps <n>          override pacing frame rate\n"
        "  --adapter <text>   force an adapter whose name contains this text\n"
        "  --log <path>       log file path\n"
        "  --verbose          one log line per frame\n"
        "  --seconds <n>      stop after n seconds (automated tests)\n"
        "  stdin              'rect x y w h' / 'quit' follow-up commands\n");
}

// Reads "rect ..." / "quit" commands; EOF means the Electron parent is gone.
static void StdinReader(HWND hwnd) {
    std::string line;
    // The page sends a 100 ms heartbeat, so log only actual changes: otherwise the log
    // collects 10 identical "ipc rect" lines per second and drowns everything else.
    int lastX = -1, lastY = -1, lastW = -1, lastH = -1;
    long long repeat = 0;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line.rfind("rect", 0) == 0) {
            int x = 0, y = 0, w = 0, h = 0;
            if (sscanf_s(line.c_str(), "rect %d %d %d %d", &x, &y, &w, &h) == 4 && g_player) {
                g_player->SetSlotRect(x, y, w, h);
                if (x != lastX || y != lastY || w != lastW || h != lastH) {
                    LOGI("ipc rect -> %d,%d %dx%d (after %lld unchanged heartbeats)", x, y, w, h, repeat);
                    lastX = x; lastY = y; lastW = w; lastH = h;
                    repeat = 0;
                } else {
                    ++repeat;
                }
            }
        } else if (line.rfind("quit", 0) == 0) {
            LOGI("ipc quit -> closing");
            PostMessageW(hwnd, WM_CLOSE, 0, 0);
            break;
        }
    }
    g_readerDone = true;
    LOGI("ipc stdin closed (host gone?) -> closing");
    PostMessageW(hwnd, WM_CLOSE, 0, 0);
}

int main(int argc, char** argv) {
    sml::PlayerConfig cfg;
    std::string logPath;
    std::string childOfHex;
    int sx = 0, sy = 0, sw = 1280, sh = 720;
    bool haveSlot = false;
    bool childMode = false;  // default: overlay (WS_CHILD is invisible over Chromium)

    for (int i = 1; i < argc; ++i) {
        const std::string a = argv[i];
        auto next = [&](const char* what) -> std::string {
            if (i + 1 >= argc) {
                printf("missing value for %s\n", what);
                Usage();
                exit(1);
            }
            return argv[++i];
        };
        if (a == "--child-of") childOfHex = next("--child-of");
        else if (a == "--mode") {
            const std::string v = next("--mode");
            childMode = (v == "child");
            if (!childMode && v != "overlay") {
                printf("unknown mode: %s (expected overlay or child)\n", v.c_str());
                return 1;
            }
        }
        else if (a == "--slot-rect") {
            const std::string v = next("--slot-rect");
            if (sscanf_s(v.c_str(), "%d,%d,%d,%d", &sx, &sy, &sw, &sh) == 4) haveSlot = true;
        } else if (a == "--file") cfg.file = next("--file");
        else if (a == "--loop") cfg.loop = true;
        else if (a == "--fps") cfg.fpsOverride = atoi(next("--fps").c_str());
        else if (a == "--seconds") cfg.maxSeconds = atof(next("--seconds").c_str());
        else if (a == "--log") logPath = next("--log");
        else if (a == "--verbose") cfg.verboseFrames = true;
        else if (a == "--adapter") {
            std::string s = next("--adapter");
            std::wstring w;
            w.resize(s.size());
            for (size_t k = 0; k < s.size(); ++k) w[k] = (wchar_t)towlower((unsigned char)s[k]);
            cfg.adapterFilter = w;
        } else if (a == "--help" || a == "-h") {
            Usage();
            return 0;
        } else {
            printf("unknown argument: %s\n", a.c_str());
            Usage();
            return 1;
        }
    }
    if (childOfHex.empty() || cfg.file.empty()) {
        Usage();
        return 1;
    }

    // Trap #1 (the big one): without per-monitor-v2 awareness Windows virtualizes our
    // coordinates at 96 dpi and the picture ends up misaligned/scaled at 125% / 150%.
    if (!SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) {
        SetProcessDPIAware();
        LOGW("PER_MONITOR_AWARE_V2 refused, fell back to system dpi aware");
    }

    if (logPath.empty()) {
        char exePath[MAX_PATH] = {0};
        GetModuleFileNameA(nullptr, exePath, MAX_PATH);
        std::string dir = exePath;
        const size_t slash = dir.find_last_of("\\/");
        if (slash != std::string::npos) dir = dir.substr(0, slash);
        CreateDirectoryA((dir + "\\logs").c_str(), nullptr);
        char stamp[64];
        SYSTEMTIME st{};
        GetLocalTime(&st);
        sprintf_s(stamp, sizeof(stamp), "%04d%02d%02d_%02d%02d%02d", st.wYear, st.wMonth, st.wDay,
                  st.wHour, st.wMinute, st.wSecond);
        logPath = dir + "\\logs\\smlrender_" + stamp + ".log";
    }
    if (!sml::LogOpen(logPath, true)) {
        printf("cannot open log file %s\n", logPath.c_str());
        return 1;
    }
    LOGI("smlrender.exe build %s %s", __DATE__, __TIME__);

    const unsigned long long raw =
        strtoull(childOfHex.c_str(), nullptr, 16);
    HWND host = (HWND)(uintptr_t)raw;
    LOGI("parent hwnd=0x%016llX (%s)", raw, IsWindow(host) ? "valid" : "NOT A WINDOW");
    if (!IsWindow(host)) {
        LOGE("parent window does not exist; nothing to attach to");
        sml::LogClose();
        return 2;
    }
    {
        RECT hc{};
        GetClientRect(host, &hc);
        POINT org{0, 0};
        MapWindowPoints(host, nullptr, &org, 1);
        LOGI("host client %ldx%ld at screen (%ld,%ld), dpi=%u", hc.right - hc.left,
             hc.bottom - hc.top, (long)org.x, (long)org.y, GetDpiForWindow(host));
    }

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"SunMoonLinkSmlrenderChild";
    wc.hCursor = nullptr;  // no cursor: input is passed through to the host
    wc.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    if (!RegisterClassExW(&wc)) {
        LOGE("RegisterClassExW failed: %lu", GetLastError());
        sml::LogClose();
        return 1;
    }

    // Trap #4: never take focus, never eat clicks meant for the Electron UI.
    DWORD exStyle = WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW;
    // Overlay: a plain popup owned by the host (no caption, no border, never a taskbar entry).
    DWORD style = WS_POPUP;
    HWND hwnd = CreateWindowExW(exStyle, wc.lpszClassName, L"SunMoonLink smlrender", style,
                                sx, sy, sw, sh, childMode ? nullptr : host, nullptr,
                                wc.hInstance, nullptr);
    if (!hwnd) {
        LOGE("CreateWindowExW failed: %lu", GetLastError());
        sml::LogClose();
        return 1;
    }
    LOGI("render window created: hwnd=0x%p mode=%s", (void*)hwnd, childMode ? "child" : "overlay");

    if (childMode) {
        // Kept for reference only: over an Electron window this ends up completely covered.
        SetParent(hwnd, host);
        SetWindowLongPtrW(hwnd, GWL_STYLE,
                          WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN);
        SetWindowPos(hwnd, HWND_TOP, sx, sy, sw, sh, SWP_NOACTIVATE | SWP_FRAMECHANGED);
    } else {
        // Owned (not parented) by the host, passed as the owner at creation time above. Windows
        // keeps an owned window directly above its owner and below unrelated apps, and hides it
        // with the owner. Never make it TOPMOST: that would float the picture over every app.
        // No Win11 rounded corners, and no DWM shadow/frame effects on this popup.
        DWORD corner = 1 /*DWMWCP_DONOTROUND*/;
        DwmSetWindowAttribute(hwnd, 33 /*DWMWA_WINDOW_CORNER_PREFERENCE*/, &corner, sizeof(corner));
        DWORD ncRender = 1 /*DWMNCRP_DISABLED*/;
        DwmSetWindowAttribute(hwnd, 2 /*DWMWA_NCRENDERING_POLICY*/, &ncRender, sizeof(ncRender));
        SetWindowPos(hwnd, nullptr, sx, sy, sw, sh,
                     SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    }
    ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    LOGI("attached: host=0x%p owner=0x%p style=0x%08lX ex=0x%08lX", (void*)host,
         (void*)GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT),
         (unsigned long)(DWORD)GetWindowLongPtrW(hwnd, GWL_STYLE),
         (unsigned long)(DWORD)GetWindowLongPtrW(hwnd, GWL_EXSTYLE));

    if (childMode) {
        cfg.childMode = true;
        if (GetParent(hwnd) != host) {
            LOGE("SetParent did not take effect (GetParent=0x%p, want 0x%p), last error %lu",
                 (void*)GetParent(hwnd), (void*)host, GetLastError());
        }
    } else {
        cfg.overlayMode = true;
    }
    cfg.hostParent = host;
    cfg.fitWindowToVideo = false;  // the host decides our size, not the video
    if (haveSlot) {
        cfg.windowW = (unsigned)sw;
        cfg.windowH = (unsigned)sh;
    }

    std::thread reader(StdinReader, hwnd);
    reader.detach();

    sml::Player player;
    g_player = &player;
    player.SetSlotRect(sx, sy, sw, sh);
    const int rc = player.Run(hwnd, cfg);
    g_player = nullptr;

    if (IsWindow(hwnd)) {
        DestroyWindow(hwnd);
    }
    UnregisterClassW(wc.lpszClassName, wc.hInstance);
    LOGI("process exiting with code %d (reader done=%d)", rc, (int)g_readerDone);
    sml::LogClose();
    return rc;
}
