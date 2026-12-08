// smplayer — standalone H.264 Annex-B player used to prove the T04 pipeline:
// FFmpeg D3D11VA hardware decode -> NV12 texture -> D3D11 flip-model present.
//
// Usage: smplayer.exe --file test.h264 [--fps N] [--loop] [--seconds N] [--frames N]
//                     [--adapter "4060"] [--log path] [--verbose] [--no-fit]
#include <windows.h>

#include <cstdio>
#include <cstring>
#include <string>

#include "sml_log.h"
#include "sml_player.h"

static sml::Player* g_player = nullptr;

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
        case WM_ERASEBKGND:
            return 1;  // we own every pixel; no flicker from background erase
        case WM_SIZE:
            if (g_player) g_player->OnResize();
            return 0;
        case WM_WINDOWPOSCHANGED:
            if (g_player) g_player->OnPositionChange();
            break;
        case WM_DPICHANGED: {
            const RECT* r = (const RECT*)lParam;
            SetWindowPos(hwnd, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top,
                         SWP_NOZORDER | SWP_NOACTIVATE);
            LOGI("WM_DPICHANGED: dpi=%u (scale %u%%), suggested %ldx%ld at (%ld,%ld)",
                      (unsigned)HIWORD(wParam), (unsigned)(HIWORD(wParam) * 100 / 96),
                      r->right - r->left, r->bottom - r->top, r->left, r->top);
            return 0;
        }
        case WM_KEYDOWN:
            if (wParam == VK_ESCAPE || wParam == 'q' || wParam == 'Q') {
                if (g_player) g_player->RequestQuit();
                DestroyWindow(hwnd);
            }
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

static void Usage() {
    printf(
        "smplayer - standalone D3D11VA H.264 player (T04 video path)\n"
        "  --file <path>      Annex-B .h264/.264 raw stream or any container (required)\n"
        "  --fps <n>          override the pacing frame rate (raw streams carry no timestamps)\n"
        "  --loop             restart the file at EOF\n"
        "  --seconds <n>      stop after n seconds of wall clock (automated tests)\n"
        "  --frames <n>       stop after n presented frames (automated tests)\n"
        "  --adapter <text>   force an adapter whose name contains this text\n"
        "  --log <path>       log file path (default: <exe dir>\\logs\\smplayer_<time>.log)\n"
        "  --verbose          also write a line per frame into the main log\n"
        "  --no-fit           do not resize the window to the video size\n"
        "  --dump <path.bmp>  debug: save the converted frame as a BMP (proves the picture)\n"
        "  --dump-back <path.bmp>  debug: save the swapchain back buffer (what Present shows)\n"
        "  --dump-at <n>      which presented frame to dump (default 60)\n");
}

int main(int argc, char** argv) {
    sml::PlayerConfig cfg;
    std::string logPath;
    int fpsOverride = 0;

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
        if (a == "--file") cfg.file = next("--file");
        else if (a == "--fps") cfg.fpsOverride = atoi(next("--fps").c_str());
        else if (a == "--loop") cfg.loop = true;
        else if (a == "--seconds") cfg.maxSeconds = atof(next("--seconds").c_str());
        else if (a == "--frames") cfg.maxFrames = _atoi64(next("--frames").c_str());
        else if (a == "--log") logPath = next("--log");
        else if (a == "--verbose") cfg.verboseFrames = true;
        else if (a == "--no-fit") cfg.fitWindowToVideo = false;
        else if (a == "--dump") cfg.dumpPath = next("--dump");
        else if (a == "--dump-back") cfg.dumpBackPath = next("--dump-back");
        else if (a == "--dump-at") cfg.dumpAtFrame = _atoi64(next("--dump-at").c_str());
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
    (void)fpsOverride;
    if (cfg.file.empty()) {
        Usage();
        return 1;
    }

    // Per-monitor DPI awareness v2: at 125%/150% the client rect stays in real pixels and
    // the swapchain follows it, so the picture can never be scaled twice or offset.
    if (!SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) {
        SetProcessDPIAware();
    }

    // Where to log: next to the exe by default.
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
        logPath = dir + "\\logs\\smplayer_" + stamp + ".log";
    }
    if (!sml::LogOpen(logPath, true)) {
        printf("cannot open log file %s\n", logPath.c_str());
        return 1;
    }

    LOGI("smplayer.exe build %s %s", __DATE__, __TIME__);
    LOGI("log file: %s", logPath.c_str());

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"SunMoonLinkSmplayerWindow";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    if (!RegisterClassExW(&wc)) {
        LOGE("RegisterClassExW failed: %lu", GetLastError());
        return 1;
    }

    RECT rc{0, 0, (LONG)cfg.windowW, (LONG)cfg.windowH};
    AdjustWindowRectExForDpi(&rc, WS_OVERLAPPEDWINDOW, FALSE, 0, GetDpiForSystem());
    HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"SunMoonLink smplayer", WS_OVERLAPPEDWINDOW,
                                CW_USEDEFAULT, CW_USEDEFAULT, rc.right - rc.left,
                                rc.bottom - rc.top, nullptr, nullptr, wc.hInstance, nullptr);
    if (!hwnd) {
        LOGE("CreateWindowExW failed: %lu", GetLastError());
        return 1;
    }
    LOGI("window created: hwnd=0x%p, client %ux%u, system dpi=%u", (void*)hwnd,
              (unsigned)cfg.windowW, (unsigned)cfg.windowH, GetDpiForSystem());

    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);
    SetForegroundWindow(hwnd);

    sml::Player player;
    g_player = &player;
    const int rc2 = player.Run(hwnd, cfg);
    g_player = nullptr;

    if (IsWindow(hwnd)) DestroyWindow(hwnd);
    UnregisterClassW(wc.lpszClassName, wc.hInstance);
    LOGI("process exiting with code %d", rc2);
    sml::LogClose();
    return rc2;
}
