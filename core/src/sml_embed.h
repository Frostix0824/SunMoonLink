// Mounting logic for a native picture inside a host window (T04 phase B), extracted so that
// smlrender.exe (file demo) and smcore.exe (live stream) share one implementation instead of
// each carrying its own copy.
//
// The working trick, and why it is not WS_CHILD: over an Electron top-level window
// (WS_EX_NOREDIRECTIONBITMAP + DirectComposition) a native child has no surface to draw into
// and ends up completely covered. So the picture lives in a borderless, owner-ed top-level
// popup that is re-positioned onto the slot's screen rect every frame:
//
//   screen position = host client-area origin + slot rect (in PHYSICAL pixels, 1:1 by contract)
//
// Rules that keep DPI and minimize correct, all of them learned the hard way:
//   - never multiply the slot rect by a DPI factor here; the page already sends physical px
//   - clamp to the host client area so the picture can never spill outside the card
//   - hide with the host when it is minimized, and re-anchor the caller's timeline (otherwise
//     the restore pays for the whole hidden interval in dropped frames)
//   - SWP_NOZORDER only: raising it every frame would float the picture over unrelated apps
#pragma once

#include <windows.h>

#include <string>

namespace sml {

class EmbedHost {
public:
    enum class State {
        Placed,    // host visible, picture positioned (placement fields valid)
        Hidden,    // host minimized / zero client area: picture hidden, caller restarts its clock
        HostGone,  // host window disappeared: caller must shut down
    };

    struct Placement {
        int x = 0, y = 0, w = 0, h = 0;  // our window's final rect, in screen pixels
        int clientW = 0, clientH = 0;     // host client area
        long clientX = 0, clientY = 0;    // host client origin, screen pixels
        unsigned dpi = 0;
        bool clamped = false;             // slot did not fit inside the client area
        bool placedNow = false;           // SetWindowPos actually ran this call
    };

    // overlayMode=true expects `self` to be a popup owned by `host` (see CreateOverlay).
    void Bind(HWND host, HWND self, bool overlayMode) {
        host_ = host;
        self_ = self;
        overlay_ = overlayMode;
        appliedX_ = appliedY_ = -99999;
        appliedW_ = appliedH_ = -1;
    }
    void SetSlot(int x, int y, int w, int h);
    bool SlotSet() const { return slotSet_; }
    bool Hidden() const { return hidden_; }
    // rect 0x0 由页面显式下发：弹窗/本机详情页打开时要求隐藏，与主窗口最小化分开记录。
    bool HiddenByRect() const { return hiddenByRect_; }
    HWND Self() const { return self_; }

    // Re-reads the host geometry and repositions `self`. Cheap enough to call every frame;
    // the 2 s self-check log (page / client / ours side by side) is throttled inside.
    State Sync(Placement* out);

    // Creates the popup: owned by `host`, never activated, click-through, no taskbar entry,
    // no Win11 rounded corners, no DWM frame.
    static HWND CreateOverlay(HWND host, const wchar_t* className, WNDPROC proc, int x, int y, int w,
                              int h);

    // 0.3-07 独占全屏：把画面窗从宿主里摘出来（去 owner、改成独立顶层窗）铺满整块输出。
    // 只改窗口形态，SetFullscreenState 那一步归 Renderer 管；退出时恢复 owner 与样式，
    // 下一次 Sync 会把画面重新摆回槽位。
    void SetExclusive(bool on);
    bool Pinned() const { return pinned_; }

private:
    HWND host_ = nullptr;
    HWND self_ = nullptr;
    bool overlay_ = false;

    bool pinned_ = false;                 // 独占态：Sync 不再摆位
    LONG_PTR savedOwner_ = 0;
    LONG_PTR savedStyle_ = 0;
    LONG_PTR savedExStyle_ = 0;

    int slotX_ = 0, slotY_ = 0, slotW_ = 0, slotH_ = 0;
    bool slotSet_ = false;

    int appliedX_ = -99999, appliedY_ = -99999, appliedW_ = -1, appliedH_ = -1;
    unsigned lastDpi_ = 0;
    long lastOrgX_ = LONG_MIN, lastOrgY_ = LONG_MIN;
    bool hidden_ = false;
    bool hiddenByRect_ = false;
    bool gone_ = false;
    double lastCheckMs_ = -1000.0;
};

}  // namespace sml
