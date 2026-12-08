// winmove.exe -- tiny per-monitor-DPI-aware window mover for the T04 test scripts.
//
// PowerShell is DPI-unaware, so SetWindowPos from a script gets virtualized by Windows and a
// "1200 px wide" request becomes 1800 px on a 150% monitor. This helper declares
// PER_MONITOR_AWARE_V2 before touching any window, so its numbers are physical pixels.
//
// Usage: winmove.exe --hwnd 0x000A1234 --rect x,y,w,h     (all physical, desktop coords)
//        winmove.exe --find SunMoonLink --rect x,y,w,h    (find by exact window title)
//        winmove.exe --find SunMoonLink --query           (print the window rect)
//        winmove.exe --clip                               (print GetClipCursor, physical px)

#include <windows.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

static HWND FindByTitle(const wchar_t* title) {
    HWND found = nullptr;
    struct Ctx {
        const wchar_t* title;
        HWND* out;
    } ctx{title, &found};
    EnumWindows(
        [](HWND h, LPARAM p) -> BOOL {
            auto* c = (Ctx*)p;
            wchar_t buf[512] = {0};
            GetWindowTextW(h, buf, 511);
            if (wcscmp(buf, c->title) == 0) {
                *c->out = h;
                return FALSE;
            }
            return TRUE;
        },
        (LPARAM)&ctx);
    return found;
}

static HWND FindByProcess(unsigned pid) {
    HWND best = nullptr;
    long long bestArea = -1;
    struct Ctx {
        unsigned pid;
        HWND* out;
        long long* area;
    } ctx{pid, &best, &bestArea};
    EnumWindows(
        [](HWND h, LPARAM p) -> BOOL {
            auto* c = (Ctx*)p;
            DWORD owner = 0;
            GetWindowThreadProcessId(h, &owner);
            if (owner != c->pid || !IsWindowVisible(h)) return TRUE;
            RECT r{};
            GetWindowRect(h, &r);
            long long area = (long long)(r.right - r.left) * (r.bottom - r.top);
            if (area > *c->area) {
                *c->area = area;
                *c->out = h;
            }
            return TRUE;
        },
        (LPARAM)&ctx);
    return best;
}

// GetClipCursor reports in the DPI space of the caller. PowerShell is DPI-unaware, so on a 150%
// monitor its numbers are scaled; this process declares PER_MONITOR_AWARE_V2 first, so printing
// the clip here gives physical pixels that can be compared with --query output.
static int PrintClip() {
    RECT cr{};
    if (!GetClipCursor(&cr)) {
        printf("GetClipCursor failed: %lu\n", GetLastError());
        return 1;
    }
    printf("clip=%d,%d %dx%d\n", (int)cr.left, (int)cr.top, (int)(cr.right - cr.left),
           (int)(cr.bottom - cr.top));
    return 0;
}

int main(int argc, char** argv) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    HWND hwnd = nullptr;
    std::wstring title;
    long long rawHwnd = 0;
    unsigned pid = 0;
    int x = 0, y = 0, w = 0, h = 0;
    bool haveRect = false, query = false, clip = false;

    for (int i = 1; i < argc; ++i) {
        const std::string a = argv[i];
        if (a == "--hwnd" && i + 1 < argc) rawHwnd = _strtoui64(argv[++i], nullptr, 16);
        else if (a == "--pid" && i + 1 < argc) pid = (unsigned)atoi(argv[++i]);
        else if (a == "--find" && i + 1 < argc) {
            std::string s = argv[++i];
            title.assign(s.begin(), s.end());
        } else if (a == "--rect" && i + 1 < argc) {
            haveRect = sscanf_s(argv[++i], "%d,%d,%d,%d", &x, &y, &w, &h) == 4;
        } else if (a == "--query") query = true;
        else if (a == "--clip") clip = true;
        else {
            printf("unknown argument %s\n", a.c_str());
            return 1;
        }
    }

    if (clip) return PrintClip();

    if (rawHwnd) hwnd = (HWND)(uintptr_t)rawHwnd;
    else if (pid) hwnd = FindByProcess(pid);
    else if (!title.empty()) hwnd = FindByTitle(title.c_str());
    if (!hwnd || !IsWindow(hwnd)) {
        printf("window not found\n");
        return 2;
    }

    if (query || !haveRect) {
        RECT r{};
        GetWindowRect(hwnd, &r);
        RECT c{};
        GetClientRect(hwnd, &c);
        POINT org{0, 0};
        ClientToScreen(hwnd, &org);
        printf("hwnd=0x%llX window=%ld,%ld %ldx%ld client=%ldx%ld clientOrigin=%ld,%ld dpi=%u\n",
               (unsigned long long)(uintptr_t)hwnd, (long)r.left, (long)r.top,
               (long)(r.right - r.left), (long)(r.bottom - r.top), (long)(c.right - c.left),
               (long)(c.bottom - c.top), (long)org.x, (long)org.y, GetDpiForWindow(hwnd));
        return 0;
    }

    if (!SetWindowPos(hwnd, nullptr, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE)) {
        printf("SetWindowPos failed: %lu\n", GetLastError());
        return 1;
    }
    Sleep(120);
    RECT r{};
    GetWindowRect(hwnd, &r);
    printf("moved: window=%ld,%ld %ldx%ld dpi=%u\n", (long)r.left, (long)r.top,
           (long)(r.right - r.left), (long)(r.bottom - r.top), GetDpiForWindow(hwnd));
    return 0;
}
