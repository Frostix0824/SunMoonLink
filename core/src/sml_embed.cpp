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

void EmbedHost::SetExclusive(bool on) {
    if (!self_ || !IsWindow(self_)) return;
    if (on == pinned_) return;
    if (on) {
        const auto t0 = std::chrono::steady_clock::now();
        auto ms = [&]() {
            return std::chrono::duration<double, std::milli>(
                       std::chrono::steady_clock::now() - t0).count();
        };
        savedOwner_ = GetWindowLongPtrW(self_, GWLP_HWNDPARENT);
        savedStyle_ = GetWindowLongPtrW(self_, GWL_STYLE);
        savedExStyle_ = GetWindowLongPtrW(self_, GWL_EXSTYLE);
        HWND ref = (host_ && IsWindow(host_)) ? host_ : self_;
        HMONITOR mon = MonitorFromWindow(ref, MONITOR_DEFAULTTONEAREST);
        MONITORINFO mi{};
        mi.cbSize = sizeof(mi);
        if (!GetMonitorInfoW(mon, &mi)) return;
        // 摘掉 owner 才能成为真正独立的顶层窗；样式改成 WS_POPUP（无边框、无标题栏）。
        SetWindowLongPtrW(self_, GWLP_HWNDPARENT, 0);
        SetWindowLongPtrW(self_, GWL_STYLE, WS_POPUP | WS_VISIBLE);
        // DXGI 只在窗口是「活动窗口」时才允许进独占；NOACTIVATE 留着永远抢不到前台。
        // 鼠标穿透（TRANSPARENT）保留，点击依旧落到页面，输入路径不变。
        SetWindowLongPtrW(self_, GWL_EXSTYLE, (savedExStyle_ & ~WS_EX_NOACTIVATE) | WS_EX_TOPMOST);
        SetWindowPos(self_, HWND_TOP, mi.rcMonitor.left, mi.rcMonitor.top,
                     mi.rcMonitor.right - mi.rcMonitor.left,
                     mi.rcMonitor.bottom - mi.rcMonitor.top,
                     SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        // 后台进程直接 SetForegroundWindow 会被前台锁挡掉；挂到当前前台线程上再抢一次。
        {
            HWND fg = GetForegroundWindow();
            DWORD fgThread = fg ? GetWindowThreadProcessId(fg, nullptr) : 0;
            DWORD meThread = GetCurrentThreadId();
            if (fgThread && fgThread != meThread) AttachThreadInput(fgThread, meThread, TRUE);
            SetForegroundWindow(self_);
            if (fgThread && fgThread != meThread) AttachThreadInput(fgThread, meThread, FALSE);
            LOGI("disp: 独占窗口抢前台 -> %s（%.0f ms，累计 %.0f ms）",
                 GetForegroundWindow() == self_ ? "拿到" : "没拿到", ms(), ms());
        }
        pinned_ = true;
        appliedX_ = appliedY_ = -99999;
        appliedW_ = appliedH_ = -1;
        LOGI("disp: overlay 摘出宿主 -> 独占 %ld,%ld %ldx%ld（%.0f ms）", (long)mi.rcMonitor.left,
             (long)mi.rcMonitor.top, (long)(mi.rcMonitor.right - mi.rcMonitor.left),
             (long)(mi.rcMonitor.bottom - mi.rcMonitor.top), ms());
    } else {
        pinned_ = false;
        SetWindowLongPtrW(self_, GWL_STYLE, savedStyle_);
        SetWindowLongPtrW(self_, GWL_EXSTYLE, savedExStyle_);
        SetWindowLongPtrW(self_, GWLP_HWNDPARENT, savedOwner_);
        SetWindowPos(self_, HWND_NOTOPMOST, 0, 0, 0, 0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        if (host_ && IsWindow(host_)) SetForegroundWindow(host_);   // 焦点还给页面，Esc/快捷键继续可用
        appliedX_ = appliedY_ = -99999;
        appliedW_ = appliedH_ = -1;   // 逼下一次 Sync 重新摆回槽位
        LOGI("disp: overlay 挂回宿主 -> 窗口化");
    }
}

EmbedHost::State EmbedHost::Sync(Placement* out) {
    Placement p;
    // 独占态：宿主在被独占面盖住，这里什么都不动，免得每帧把画面拽回槽位。
    if (pinned_ && self_ && IsWindow(self_)) {
        RECT wr{};
        GetWindowRect(self_, &wr);
        p.x = (int)wr.left;
        p.y = (int)wr.top;
        p.w = (int)(wr.right - wr.left);
        p.h = (int)(wr.bottom - wr.top);
        if (out) *out = p;
        return State::Placed;
    }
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
