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
    // 0.11-H 卡9：把画面槽改挂到另一个宿主窗口（标签拖出成独立窗口 / 合回主窗时用）。
    // 只换 owner 与几何参照，slot 值保持不动，下一帧 Sync 按新宿主重新定位；进程/解码会话不动。
    bool RebindHost(HWND newHost);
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

    private:
    HWND host_ = nullptr;
    HWND self_ = nullptr;
    bool overlay_ = false;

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
