#include "sml_embed.h"

#include <chrono>

#include <dwmapi.h>

#include "sml_log.h"

namespace sml {

namespace {

double EmbedNowMs() {
    using namespace std::chrono;
    return (double)duration_cast<microseconds>(steady_clock::now().time_since_epoch()).count() /
           1000.0;
}

}  // namespace

void EmbedHost::SetSlot(int x, int y, int w, int h) {
    slotX_ = x;
    slotY_ = y;
    slotW_ = w;
    slotH_ = h;
    slotSet_ = true;
}

bool EmbedHost::RebindHost(HWND newHost) {
    if (!newHost || !IsWindow(newHost)) return false;
    host_ = newHost;
    gone_ = false;
    if (overlay_ && self_ && IsWindow(self_)) {
        // WS_POPUP 的 owner 可以在运行期换：换完 next Sync 就会从新宿主的 client 原点重新算位置。
        SetWindowLongPtrW(self_, GWLP_HWNDPARENT, (LONG_PTR)newHost);
        SetWindowPos(self_, nullptr, 0, 0, 0, 0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        // 旧宿主坐标系下的位置立刻失效，先藏起来等新宿主的第一条 rect，避免闪一下。
        if (!hidden_) {
            hidden_ = true;
            ShowWindow(self_, SW_HIDE);
        }
    }
    appliedX_ = appliedY_ = -99999;
    appliedW_ = appliedH_ = -1;
    lastDpi_ = 0;
    lastOrgX_ = lastOrgY_ = LONG_MIN;
    lastCheckMs_ = -1000.0;
    LOGI("rebind host -> 0x%llX (owner switched, waiting for new slot)",
         (unsigned long long)(uintptr_t)newHost);
    return true;
}

HWND EmbedHost::CreateOverlay(HWND host, const wchar_t* className, WNDPROC proc, int x, int y,
                             int w, int h) {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = proc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = className;
    wc.hCursor = nullptr;  // no cursor: input passes through to the host
    wc.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
        LOGE("RegisterClassExW(%ls) failed: %lu", className, GetLastError());
        return nullptr;
    }

    // Never take focus, never eat clicks meant for the host UI, no taskbar entry.
    const DWORD exStyle = WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW;
    HWND self = CreateWindowExW(exStyle, className, L"SunMoonLink picture", WS_POPUP, x, y, w, h,
                                host /* owner */, nullptr, wc.hInstance, nullptr);
    if (!self) {
        LOGE("CreateWindowExW failed: %lu", GetLastError());
        return nullptr;
    }
    // No Win11 rounded corners, no DWM shadow/frame effects on this popup.
    DWORD corner = 1 /*DWMWCP_DONOTROUND*/;
    DwmSetWindowAttribute(self, 33 /*DWMWA_WINDOW_CORNER_PREFERENCE*/, &corner, sizeof(corner));
    DWORD ncRender = 1 /*DWMNCRP_DISABLED*/;
    DwmSetWindowAttribute(self, 2 /*DWMWA_NCRENDERING_POLICY*/, &ncRender, sizeof(ncRender));
    SetWindowPos(self, nullptr, x, y, w, h,
                 SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    return self;
}


EmbedHost::State EmbedHost::Sync(Placement* out) {
    Placement p;
    if (!host_ || !IsWindow(host_)) {
        if (!gone_) {
            gone_ = true;
            LOGE("host window 0x%llX no longer exists -> shutting down",
                 (unsigned long long)(uintptr_t)host_);
        }
        if (out) *out = p;
        return State::HostGone;
    }

    RECT pc{};
    GetClientRect(host_, &pc);
    const int cw = (int)(pc.right - pc.left);
    const int ch = (int)(pc.bottom - pc.top);
    p.clientW = cw;
    p.clientH = ch;

    if (IsIconic(host_) || cw <= 0 || ch <= 0) {
        // Host minimized: disappear with it. The caller must re-anchor its clock here, that is
        // what keeps "restore" from paying for the whole hidden interval in dropped frames.
        if (overlay_ && !hidden_) {
            hidden_ = true;
            ShowWindow(self_, SW_HIDE);
            LOGI("host minimized -> overlay hidden");
        }
        if (out) *out = p;
        return State::Hidden;
    }
    // Un-minimize: for a few milliseconds the host still reports the iconic placeholder client
    // (144x20 at -31992,-32000). Placing from that would clamp us to 1x1 and flash at the wrong
    // spot, so hold the last good geometry until the real client area is back.
    if (cw < 64 || ch < 64) {
        p.x = appliedX_;
        p.y = appliedY_;
        p.w = appliedW_;
        p.h = appliedH_;
        if (out) *out = p;
        return State::Placed;
    }
    // rect 0x0 是页面显式要求隐藏（打开「+」弹窗 / 本机详情页时下发）：只改语义、不加新命令。
    // 与主窗口最小化的 hidden_ 分开记录，恢复时互不覆盖；不要再把 0 钳成 1x1。
    const bool rectZero = slotSet_ && (slotW_ < 1 || slotH_ < 1);
    if (rectZero) {
        if (overlay_ && !hiddenByRect_) {
            hiddenByRect_ = true;
            ShowWindow(self_, SW_HIDE);
            LOGI("rect 0x0 -> overlay hidden by request");
        }
        if (out) *out = p;
        return State::Hidden;
    }
    if (overlay_ && (hidden_ || hiddenByRect_)) {
        hidden_ = false;
        hiddenByRect_ = false;
        ShowWindow(self_, SW_SHOWNOACTIVATE);
        LOGI("host restored / rect restored -> overlay shown");
    }

    POINT org{0, 0};
    MapWindowPoints(host_, nullptr, &org, 1);
    p.clientX = org.x;
    p.clientY = org.y;

    const unsigned dpi = GetDpiForWindow(host_);
    p.dpi = dpi;
    if (dpi != lastDpi_) {
        lastDpi_ = dpi;
        LOGI("host dpi=%u (scale %u%%)", dpi, dpi * 100u / 96u);
    }
    if (org.x != lastOrgX_ || org.y != lastOrgY_) {
        lastOrgX_ = org.x;
        lastOrgY_ = org.y;
    }

    if (!slotSet_) {
        if (out) *out = p;
        return State::Placed;  // no target rect yet: stay where we are
    }

    int sx = slotX_, sy = slotY_, w = slotW_, h = slotH_;
    // 1:1 by contract: the page already hands us PHYSICAL pixels (its CSS rect scaled by
    // devicePixelRatio), and the host only supplies the client-area screen origin. Multiplying
    // again here is exactly what pushed the picture outside the card at 125% / 150%.
    const int pageX = sx, pageY = sy, pageW = w, pageH = h;

    if (sx < 0) sx = 0;
    if (sy < 0) sy = 0;
    if (sx > cw - 1) sx = cw - 1;
    if (sy > ch - 1) sy = ch - 1;
    bool clamped = false;
    if (w > cw - sx) {
        w = cw - sx;
        clamped = true;
    }
    if (h > ch - sy) {
        h = ch - sy;
        clamped = true;
    }

    const int putX = overlay_ ? (int)org.x + sx : sx;
    const int putY = overlay_ ? (int)org.y + sy : sy;

    p.x = putX;
    p.y = putY;
    p.w = w;
    p.h = h;
    p.clamped = clamped;

    if (putX != appliedX_ || putY != appliedY_ || w != appliedW_ || h != appliedH_) {
        // SWP_NOZORDER on purpose: move/resize only. The owner relationship already keeps us
        // directly above the host and below unrelated apps.
        SetWindowPos(self_, nullptr, putX, putY, w, h,
                     SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOCOPYBITS | SWP_NOSENDCHANGING);
        LOGI("%s placed: %d,%d %dx%d (host client %dx%d at screen %ld,%ld, dpi %u)",
             overlay_ ? "overlay" : "child", putX, putY, w, h, cw, ch, (long)org.x, (long)org.y,
             dpi);
        appliedX_ = putX;
        appliedY_ = putY;
        appliedW_ = w;
        appliedH_ = h;
        p.placedNow = true;
    }

    // Self check, every 2 s, three rects side by side so a mismatch can be localised at once:
    //   page   -> what the page asked for (physical px, relative to the host client area)
    //   client -> the host client area in screen px (our only reference point)
    //   ours   -> what our own window really is on screen
    const double checkMs = EmbedNowMs();
    if (checkMs - lastCheckMs_ >= 2000.0) {
        lastCheckMs_ = checkMs;
        RECT wr{};
        GetWindowRect(self_, &wr);
        LOGI("rectcheck page=(%d,%d %dx%d) client=(%ld,%ld %dx%d) ours=(%ld,%ld %dx%d) "
             "expect=(%d,%d) %s",
             pageX, pageY, pageW, pageH, (long)org.x, (long)org.y, cw, ch, (long)wr.left,
             (long)wr.top, (int)(wr.right - wr.left), (int)(wr.bottom - wr.top), putX, putY,
             clamped ? "CLAMPED" : "ok");
    }

    if (out) *out = p;
    return State::Placed;
}

}  // namespace sml
