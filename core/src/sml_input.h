// T07 task 1: absolute (desktop) mouse input for the picture window.
//
// Why not WM_MOUSEMOVE / WM_LBUTTONDOWN: the overlay popup is WS_EX_TRANSPARENT + WS_EX_NOACTIVATE
// on purpose (T05-C). Making it a normal window would eat the clicks the page needs, and the page
// underneath the picture is still live UI. So the two halves are collected differently:
//
//   position : GetCursorPos each tick. The process is per-monitor DPI aware, so this is already
//              physics pixels; ScreenToClient on the overlay gives the client rect the renderer
//              drew into. No devicePixelRatio anywhere on this path.
//   buttons  : Raw Input with RIDEV_INPUTSINK into a hidden window owned by this thread. Raw input
//              is a copy, not a grab: the page keeps receiving everything it used to.
//
// Both run on one dedicated thread (1 ms wait on a message loop, no busy spin), which is the T07
// iron rule: input never shares a loop with decode/present, or the cursor starts drifting.
#pragma once

#include <windows.h>

#include <atomic>
#include <mutex>
#include <string>
#include <thread>

#include "sml_renderer.h"  // FrameMap

namespace sml {

// 0.6.3-A3：可配置热键（释放鼠标 / 停流）。表达式与页面 normHotkey 同一份用户数据：
// " + " 连接，修饰键 Ctrl/Alt/Shift/Win 顺序与大小写无关；主键见 ParseHotkey。
struct HotkeySpec {
    bool ctrl = false;
    bool alt = false;
    bool shift = false;
    bool win = false;
    int vk = 0;
};
struct HotkeySlot {
    bool enabled = false;  // false = 未绑定（永远不命中）；默认键位由 smcore_main 启动时设好
    HotkeySpec spec;
    std::string text;      // 规范化后的显示文本（日志/提示直接用这一份）
};
// 解析失败（空串/纯修饰键/无法识别的主键/多个主键）返回 false 并写 err；成功时写规范化文本。
bool ParseHotkey(const std::string& expr, HotkeySpec* out, std::string* err, std::string* canon);
// 全局键位读写：写侧整体替换一份（IpcReader/启动参数），读侧每次取一份完整快照，不做局部字段拼装。
bool SetHotkeyRelease(const std::string& expr, std::string* err);
bool SetHotkeyStop(const std::string& expr, std::string* err);
HotkeySlot GetHotkeyRelease();
HotkeySlot GetHotkeyStop();
// 轮询用：修饰键状态与配置完全一致（多按少按都不算）且主键按着才命中。
bool MatchHotkey(const HotkeySpec& spec);

// ClipCursor 是桌面级设置，实测被强杀的进程不会把它放开（光标会永久夹在卡片里）。
// 所以进锁时顺带起一个独立的小守护进程：父进程一消失就放开裁剪、并把系统光标方案还原
// （0.6-B1：旧版用 SetSystemCursor 全局替换过系统光标，硬杀会留下透明光标；守护这里
// SPI_SETCURSORS 一并恢复；新版本身不再改系统光标表，见 sml_input.cpp）。
// RunClipGuard 是守护进程那一侧（smcore.exe --clip-guard <pid> <l> <t> <r> <b>）。
void SpawnClipGuard(const RECT& card);
int RunClipGuard(unsigned parentPid, const RECT& card);

// 0.6-B1：新会话/自动重连开始时先把桌面级输入状态兜底还原（放开裁剪 + SPI_SETCURSORS），
// 再继续串流；避免上一次进程被硬杀留下的裁剪/旧透明光标继续影响用户。
void RestoreDesktopInputState(const char* why);

// 0.6-B1：画面窗（overlay）是否隐藏光标（只在画面里、正在串流、有焦点、未暂停时）。
// 由 InputPump::Tick 每 8ms 更新，PictureWndProc 的 WM_SETCURSOR 只读它。
// 光标是「按窗口」隐藏（SetCursor(blank)），不是改系统光标表：窗口一销毁/进程一被杀，
// 光标立即恢复正常，不需要用户重启电脑。
extern std::atomic<bool> g_hidePictureCursor;

class InputPump {
public:
    // 0.6-B1 鼠标三档。枚举与界面文案的映射在 main 侧统一做。
    enum class MouseMode { Smart = 0, Host = 1, Client = 2 };
    // 0.6-B1 系统键捕获三态（与官方同名同序）：CSK_OFF / CSK_FULLSCREEN / CSK_ALWAYS。
    enum class SysKeysMode { Off = 0, Fullscreen = 1, Always = 2 };
    // 0.6-B1 智能档 S6：本次会话启动目标类型（只看启动目标，不猜实时前台应用）。
    enum class AppKind { Unknown = 1, Desktop = 2, NonDesktop = 3 };
    struct Stats {
        long long ticks = 0;
        long long movesSent = 0;
        long long absSentTotal = 0;  // 0.6.1：累计成功发出的绝对位置包（含按键/抬起前强制补发）
        double lastAbsSendMs = 0.0;  // 0.6.1：最后一次成功发出绝对位置的时刻（NowMs 基准，0=从未）
        double lastInputMs = 0.0;    // 0.6.1：最后一次本机鼠标输入（移动/按键/滚轮）的时刻（0=从未）
        long long clicks = 0;
        long long wheel = 0;
        long long outside = 0;   // cursor entered a black bar / left the picture (rejected, not clamped)
        long long inactive = 0;  // rejected because our window was not the foreground app
        long long keys = 0;      // keyboard events forwarded (down + up)
        // 任务 A：键盘
        long long keyRepeats = 0;  // raw-input auto-repeat dropped (the host makes its own repeat)
        long long keyUpForced = 0; // releases we had to synthesise (focus loss / stop / Esc)
        int keysHeld = 0;          // keys currently held on the host, by our accounting
        int lastVk = 0;            // last forwarded key, after normalisation
        int lastMods = 0;          // modifier mask that went with it
        int lastExt = 0;           // MODIFIER_EXTENDED set on that event
        double keyMaxGapMs = 0.0;  // worst gap between two forwarded key events (60 s test)
        // 任务 2（相对模式）
        long long relSends = 0;    // 发出去的相对包数
        long long relDx = 0;       // 累计发出的 delta（诊断"边缘继续推还在走"）
        long long relDy = 0;
        long long relDropped = 0;  // 退出锁定时丢弃的未发送余量（像素）
        long long relMaxBatch = 0; // 单次最大 delta，验证没有"一次性甩一大坨"
        bool locked = false;       // 当前是否处于相对模式
        long long errors = 0;    // LiSend* refused (input stream not up yet, queue full, ...)
        // Raw diagnostics: prove whether a press actually reached us, and whether our own
        // "already down" flag ever got in the way (that is what turns a double click into one click).
        long long rawDowns = 0;  // DOWN flags seen in raw input
        long long rawUps = 0;    // UP flags seen
        long long stuckFixes = 0;  // DOWN arrived while we still thought it was held -> forced release first
        int lastFx = -1, lastFy = -1;
        int lastNormX = -1, lastNormY = -1;  // what LiSendMousePositionEvent ends up sending
        int frameW = 0, frameH = 0;
        int rx = 0, ry = 0, rw = 0, rh = 0;
        double tickHz = 0.0;
        double moveHz = 0.0;
        double maxTickGapMs = 0.0;
        double maxSendGapMs = 0.0;
    };

    ~InputPump();

    // overlay  : the picture popup (position reference, also the "is it still visible" check)
    // hostRoot : the Electron window; input is only sent while it is the foreground window
    // renderer : source of the frame rect / frame size (see Renderer::GetFrameMap)
    // connected: stream state, so a dropped stream stops sending instead of clicking into nothing
    bool Start(HWND overlay, HWND hostRoot, Renderer* renderer,
               const std::atomic<bool>* connected, std::string* err);
    void Stop();
    // 0.11-H 卡9：宿主窗口换了一个（画面槽重挂到独立窗口 / 合回主窗），输入线程下一次判定起用新宿主。
    void RebindHost(HWND newHost) { host_.store(newHost); }

    Stats Snapshot() const;
    // One line every 5 s from the render loop (rates + worst gaps + current landing point).
    void LogStats();

    // 0.6.2-D2：IPC unlock：请求退出当前捕获锁定并补松按键（关标签/切标签收尾等），
    // 由 input 线程的 flush 段执行（先 ExitLock 再清 lockApplied_/locked_）。返回调用时是否锁定。
    bool ReleaseLock();
    // 0.6.2-D2：退出前把已经收到的解锁请求（flush 段 why==0）让 input 线程跑完再 Stop()。
    // stdin 的 unlock 与 quit 前后脚到达；不先跑会被 Stop() 兜底抢先清掉，既看不到「解锁请求」日志，
    // 也会跳过「先 ExitLock 再清 lockApplied_/locked_」的路径。等待期间禁止 want 自动重捕。
    void DrainPendingUnlock(int maxMs = 200);
    // 断流/进程要退了：把"我按下过"的键和鼠标按钮全部补一个松。只递标志，由 input 线程执行，
    // 因为 keyDown_/down_ 只在那个线程里读写。streambreak 用来区分日志原因。
    void RequestReleaseAll(bool streambreak);
    void SetLocked(bool on) { locked_.store(on); }
    bool Locked() const { return locked_.load(); }
    // 0.6.4-E：系统键捕获钩子路径置的「停流热键已按下」一次性标志；主循环每拍取一次并清零。
    bool ConsumeHotkeyStopPending() { return hotkeyStopPending_.exchange(false); }
    // 0.6.4-E：低级键盘钩子是否安装成功。钩子在时热键统一读钩子自维护的物理边沿（未捕获时钩子照常
    // 跟踪但不吞键），钩子不在时才退回 AsyncKeyDown 轮询；两者不同时生效，避免同一次按下被算两次。
    bool HookInstalled() const { return hookInstalled_.load(); }
    // 0.11-C 卡4：这一路会话的 overlay 当前是否可见（= 它是当前可见标签、没被 rect 0×0 隐藏、宿主没最小化）。
    // 释放鼠标 / 停流热键只归可见会话：两路并行时隐藏会话的 core 不消费热键，否则按一次停流键两路一起退。
    bool OverlayVisible() const { return overlay_ != nullptr && IsWindowVisible(overlay_) != 0; }
    // 0.11-I 卡10：热键（释放鼠标 / 停流）归属判据 = 本会话宿主窗口是否在前台（Active()）。
    // 多宿主窗口（主窗 + 独立窗）各自 overlay 都可见，单看 OverlayVisible 两路都会消费热键；
    // 按前台归属后按一次只作用于当前聚焦那一路。
    bool HotkeyOwner() const { return Active(); }
    /* 0.2-11 仅观看：被控端同时只认一个控制者，没拿到令牌的一方在这一侧自律——
       一个输入包都不发（键鼠/手柄/剪贴板全停），画面照收。打开时先补松已按下的键。 */
    void SetWatchOnly(bool on);
    bool WatchOnly() const { return watchOnly_.load(); }
    /* 0.10 卡5：菜单闸——置顶菜单打开期间由渲染层经 stdin `menugate 1/0` 控制。
       与仅观看是两个独立闸位、互不覆盖：任一为真都一个包不发；但 menuGate 为真时，
       本闸内第一次「点在画面上的左键按下」会打一行 `UIMENU down`（只打印、绝不进发送路径），
       供渲染层收起菜单（并复位本闸）。闸复位时清掉「已报过」标记。 */
    void SetMenuGate(bool on);
    bool MenuGate() const { return menuGate_.load(); }
    // 画面暂停（收帧超时 2 秒）：停发，但绝不补松。恢复后原样接着发，按键状态不动。
    void SetPaused(const std::atomic<bool>* p) { paused_ = p; }
    // 任务 B 悬停接管：网页层用 CSS 矩形判断光标在不在画面里，把布尔值经 IPC 递进来。
    void SetHover(const std::atomic<bool>* h) { hover_ = h; }

    // 0.6-B1：配置/状态从 stdin 线程递进来，全部由 input 线程在 Tick 里落地。
    void SetMouseMode(MouseMode m) { mouseModeReq_.store((int)m); }
    void SetSysKeysMode(SysKeysMode m) { sysKeysModeReq_.store((int)m); }
    void SetDispMode(int m) { dispMode_.store(m); }
    void SetChromeOver(bool on) { chromeOver_.store(on); }
    void SetAppKind(AppKind k) { appKind_.store((int)k); }

private:
    static LRESULT CALLBACK SinkProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp);
    static LRESULT CALLBACK LowLevelKeyboardProc(int nCode, WPARAM wp, LPARAM lp);
    void Run();
    void Tick();
    void OnRawInput(LPARAM lp);
    void OnButtons(unsigned short flags, short wheelDelta);
    void OnKey(const RAWKEYBOARD& kb);
    void HandleHookedKey(WPARAM wparam, bool up, bool ext);
    void EmitPageClick(bool down);
    // 0.6.4-D：画面内左键按下 → 通知 Electron 主进程调用 win.focus() 把宿主窗口拿回前台。
    void EmitFocusRequest();
    void EnterLock(bool centerCursor);
    void ExitLock(const char* why);
    // 任务 A：键盘状态（全部只在 input 线程读写）
    unsigned char ModifierMask() const;
    void SendKey(int vk, bool down, bool ext);
    void ReleaseAllKeys(const char* why);
    void ReleaseAllButtons();
    // 0.6-B1 智能档：按 A 卡 04 的 8 个信号与固定顺序求值并写一行日志。
    struct SmartDecision { bool relative = false; const char* reason = ""; int fallback = 0; bool valid = false; };
    SmartDecision EvalSmart(bool* full, bool* cursorIn, bool* focused, bool* locked, int* appOut, bool* clicked) const;
    void LogSmart(const SmartDecision& d, bool full, bool cursorIn, bool focused, bool locked, int app, bool clicked);

    bool Active() const;
    // 0.13-1：本程序任一顶层窗口在前台（主窗 / 串流画面窗 / 置顶浮层·菜单窗 / 0.11 拖出的独立窗）。
    // 判定：本会话宿主及其子窗/附属窗 / overlay 自己及子窗 / 宿主所在 Electron 主进程的窗口 / 本 core 进程的窗口。
    // 第三方进程在前台恒为 false（键盘一个字节都不发）。
    bool OursForeground() const;
    // 0.6.4-D：键盘放行判据——0.13-1 起前台判定放开到「本程序任一顶层窗口」（OursForeground），
    // 兜底口径仅放行「前台为空 / 桌面 / 任务栏 / 本程序」，
    // 前台是任何第三方应用（记事本、浏览器…）一律不转发。MouseCanAct 只用于鼠标能否操作画面，不参与键盘放行。
    bool KeyboardAllowed() const;
    // 0.6.1：日志回显用——光标在不在画面里（悬停接管已删，它不再触发任何发送）。
    bool HoverOnly() const;
    // 界面状态提示用：光标在画面矩形里、没暂停（不看焦点）。描边亮 = 鼠标能操作，就靠它。
    // 0.6.4-D：只用于鼠标能否操作画面与 HUD mouse=，不参与键盘放行（键盘只认 Active()/KeyboardAllowed）。
    bool MouseCanAct() const;
    bool Target(FrameMap* map, int* fx, int* fy, bool allowOutside) const;
    // 0.10 卡5：光标当前命中的顶层窗是不是「我们自己的画面」（overlay 自己 / 宿主 Electron 窗及其子窗）。
    // 菜单窗是 Electron 的另一个顶层窗（owner 不是 child），命中的根不是 host_ → 不算点画面。
    bool HitOwnPicture() const;
    void SendPosition(const FrameMap& map, int fx, int fy, bool force);
    // 0.6.3-B：本机箭头是否应显示（只用于画面内本机光标隐藏判定；不再代表「是否走相对发送」）。
    //   Client（使用主控端鼠标）→ 显示本机箭头；Host（使用被控端鼠标）→ 不显示（只显示被控端箭头）；
    //   Smart（智能）→ 桌面/判不出（非相对态）显示；游戏（相对态）隐藏；Ctrl+Alt+Enter 释放态显示。
    bool ClientMouseSemantics() const;
    // 0.6.2-D1：当前是否「相对语义」——只有智能档求值为相对态时为真。
    // 锁定不再等于相对：使用被控端鼠标档是「绝对加锁」，捕获后仍走绝对位置发送。
    bool RelativeSemanticsNow() const;
    // 0.6.3-B：主机光标通道（IDX_CURSOR 0x5509）的档位参与判定——「使用主控端鼠标」与「智能」两档。
    // 口径变更：推翻 0.6.1-C2「智能档自动相对态不碰主机光标」——0.6.3 起智能档整档也走主机光标通道
    // （主机在智能档整档不画光标，箭头由本机按桌面/游戏/释放三态决定显示或隐藏）。
    // 函数名沿用历史名称，不再只代表「显式选了使用主控端鼠标这一档」。使用被控端鼠标档不参与。
    bool ExplicitClientMouseMode() const;
    // 0.6.1：刷新本机鼠标输入活动时间戳（移动 / 按键 / 滚轮）。
    void NoteInput();
    // 0.6.1-D：是否已拿到首帧（渲染器画幅几何已发布）——主机光标通道要等首帧后再开。
    bool FirstFrameReady() const;
    // 0.6.1-D：按「档位 + 连接状态 + 首帧」维护主机光标通道（LiSendCursorModePacket，0x5509）。
    void UpdateHostCursorState();

    HWND overlay_ = nullptr;
    std::atomic<HWND> host_{nullptr};   // 0.11-H 卡9：运行期可换宿主（RebindHost）
    HWND sink_ = nullptr;             // hidden raw-input target, created on the input thread
    Renderer* renderer_ = nullptr;
    const std::atomic<bool>* connected_ = nullptr;
    const std::atomic<bool>* paused_ = nullptr;  // 画面暂停期间不发任何包
    const std::atomic<bool>* hover_ = nullptr;   // 网页层：光标在不在画面矩形里（只做调试回显，不参与判断）
    bool hudMouse_ = false;   // 上一次推给界面的鼠标态（变化才发，别刷屏）
    bool hudKb_ = false;      // 上一次推给界面的键盘态
    bool hudReleased_ = false; // 0.6.4-A：上一次推给界面的「本档已释放」态（追加在 hud 行尾）
    int hudMode_ = -1;         // 0.6.4-A：上一次推给界面的档位（0=client 1=host 2=smart）
    bool hudHide_ = false;     // 0.6.4-B：上一次推给界面的「画面内本机箭头隐藏」态（hud 行尾 hide=，给全屏浮层窗）

    HANDLE wake_ = nullptr;
    HANDLE ready_ = nullptr;
    std::thread thread_;
    std::atomic<bool> stop_{false};
    std::atomic<bool> startOk_{false};
    std::atomic<bool> locked_{false};  // 任务 4 的"点击画面进入锁定"旧标志；0.6.2 捕获主判据是 lockApplied_，解锁请求清零它
    std::atomic<bool> watchOnly_{false};  // 0.2-11 仅观看：true 时任何输入都不发包
    // 0.10 卡5：菜单闸（与 watchOnly_ 独立并存）。menuFirstDownReported_ = 本闸内是否已打过 UIMENU down。
    std::atomic<bool> menuGate_{false};
    std::atomic<bool> menuFirstDownReported_{false};
    // 0.10 卡5：把「已上报 UIMENU down 的那次左键按下」配对的抬起也吞掉。
    // 菜单闸复位往往发生在按下同一瞬间（主进程收 UIMENU down → 收起菜单 → menugate 0），
    // 随后到达的左键抬起若放行，会以「只有松开没有按下」的按钮包发到主机并带走光标位置。
    // 只在抬起这一包是纯 LEFT_UP（不含 DOWN）时吞；同一包里有 DOWN 视为新的一击，不吞。
    std::atomic<bool> menuSwallowLeftUp_{false};
    std::atomic<bool> flushReq_{false};  // 主线程请求补松全部按键并解锁（IPC unlock / 断流 / 仅观看 / 切档 / 菜单闸）
    std::atomic<bool> flushBusy_{false}; // 0.6.2-D2：input 线程正在执行 flush 段
    std::atomic<bool> draining_{false};  // 0.6.2-D2：退出收尾等待解锁请求执行中，want 强制 false，避免下一拍又重捕
    std::atomic<int> flushWhy_{0};       // 0=解锁请求(IPC unlock)，1=断流，2=进入仅观看，3=快捷键/模式切换，4=进入菜单闸

    // 0.6-B1：请求态（stdin/主线程写）与 input 线程落地态
    std::atomic<int> mouseModeReq_{(int)MouseMode::Smart};
    std::atomic<int> mouseMode_{(int)MouseMode::Smart};
    std::atomic<int> sysKeysModeReq_{(int)SysKeysMode::Off};
    std::atomic<int> sysKeysMode_{(int)SysKeysMode::Off};
    std::atomic<int> dispMode_{0};
    std::atomic<bool> chromeOver_{false};
    std::atomic<int> appKind_{(int)AppKind::Unknown};
    std::atomic<bool> sysKeysCaptureActive_{false};
    std::atomic<bool> smartRelative_{false};      // 智能档本次求值落在相对档（input 线程）
    const char* lastSmartReason_ = "";
    bool lastSmartRelative_ = false;
    bool lastSmartFallback_ = false;
    bool smartLogged_ = false;
    bool clickedInPicture_ = false;   // S7：本轮会话在画面内按过左键（排除 chrome 浮层）
    bool pendingCapture_ = false;     // 未捕获状态下的第一次左键按下被吃掉，等松开进入捕获
    bool pendingCaptureSmart_ = false;
    bool pageClickDown_ = false;
    bool hookKeyDown_[256] = {false};
    bool hookHandled_[256] = {false};
    // 0.6.4-E：系统键捕获开启时，钩子会吞掉热键主键（默认 Enter / Q），被吞键不更新系统异步键状态，
    // 原先 Tick / 主循环的 AsyncKeyDown 轮询对它恒为假。这里在钩子路径按归一化 vk 自维护被吞主键的
    // 物理按下态（只在输入线程读写），物理按下沿置一次 pending；长按自动重复不重复置位，抬起后可再次置位。
    // 钩子回调只做状态记录，不做释放鼠标/关标签页/写日志；pending 由 Tick（释放）与主循环（停流）各消费一次。
    bool hookHotkeySwallowedDown_[256] = {false};
    std::atomic<bool> hotkeyReleasePending_{false};
    std::atomic<bool> hotkeyStopPending_{false};
    std::atomic<bool> hookInstalled_{false};
    bool winHeld_ = false;
    // 0.6.2-D1 鼠标档位语义返工状态（全部只在 input 线程读写）
    bool userReleasedInMode_ = false;       // 本档内被用户显式强制释放（Ctrl+Alt+Enter）：
                                            // 不再自动重新捕获，直到再按一次 Ctrl+Alt+Enter 或画面内左键点击
    std::atomic<bool> needPosSync_{false};  // 下一次绝对发送强制对齐一次（跳过 kIdleReleaseMs 与 wasOutside 短路）
    std::atomic<bool> needLockNow_{false};  // 请求下一拍立即进入捕获（切到被控端档 / Ctrl+Alt+Enter 再按 / 点击恢复）
    bool caeComboPrev_ = false;             // Ctrl+Alt+Enter 边沿轮询
    bool idleReleased_ = false;             // 停手释放（kIdleReleaseMs）已生效
    bool firstFrameSeen_ = false;           // 首帧已到达（needPosSync_ 置位时机）
    HHOOK kbHook_ = nullptr;
    bool hideCursorPosted_ = false;
    double lastModeLogMs_ = 0.0;
    // 0.6.4-B：s1 修复——chromeOver_ 进入沿去抖（input 线程）与透明光标周期重设计时。
    double chromeOverSinceMs_ = 0.0;
    bool chromeOverDebounced_ = false;
    double lastCursorReassertMs_ = 0.0;

    mutable std::mutex stMu_;
    Stats st_;

    // input thread only
    int lastFx_ = -1, lastFy_ = -1;
    double lastTickMs_ = 0.0;
    double lastSendMs_ = 0.0;
    bool wasOutside_ = false;
    bool down_[5] = {false, false, false, false, false};  // L R M X1 X2 we actually pressed
    double lastPressMs_[5] = {0, 0, 0, 0, 0};            // when that press went out
    // 任务 A：键盘。按归一化后的 VK 索引（L/R 修饰键合一），只由 input 线程读写。
    bool keyDown_[256] = {false};
    double lastKeyMs_ = 0.0;
    // 0.6.1：本机鼠标输入活动时间戳（空闲释放 500ms 的门槛）与光标变化检测，input 线程读写
    double lastInputMs_ = 0.0;
    bool hasCursorSeen_ = false;
    int lastCursorX_ = 0, lastCursorY_ = 0;
    // 0.6.1-D：主机光标通道记账（input 线程）。hostCursorChannelOn_ = 已发 mode=1（或认为主机
    // 处于本机光标通道开启态），离开 / 断流 / 退出时据此发一次 mode=0；hostCursorLastTryMs_ =
    // 上次尝试发请求的时刻（失败按 kHostCursorRetryMs 重试）；hostCursorFailLogged_ = 失败日志限流。
    bool hostCursorChannelOn_ = false;
    bool hostCursorFailLogged_ = false;
    double hostCursorLastTryMs_ = 0.0;
    // 0.6.3-B：主机光标通道降级判据（input 线程读写；InputPump 每个会话进程新建一份，不做跨会话缓存）。
    //   hostCursorCapable_：握手能力位 LiGetHostFeatureFlags() bit 0x40（cursor_shape），每会话只读一次。
    //     主机仅在采集后端 type=="ddx"||"vdd"（cursor_channel::producer_available()）时置位；
    //     为假（老版本主机、ram 回退后端）→ 智能档整档不发 0x5509，直接降级旧行为。
    //   hostCursorDegraded_：本次会话已判定主机光标通道不可用（mode=1 发包连续失败 3 次或自首次失败
    //     累计 1500ms 仍未成功）→ 停发、隐藏本机箭头回到旧行为，不再重试。
    bool hostCursorCapable_ = false;
    bool hostCursorCapableRead_ = false;
    bool hostCursorDegraded_ = false;
    int hostCursorFailCount_ = 0;
    double hostCursorFirstFailMs_ = 0.0;
    // 任务 2：相对模式（锁定期间）状态，全部由 input 线程读写
    std::atomic<bool> lockApplied_{false};   // 线程侧认定的锁定状态（和 locked_ 比对出迁移）
    int accX_ = 0, accY_ = 0;                // 累积的 raw delta，等下一次 Tick 发走
    POINT savedPos_{0, 0};                   // 锁定前光标位置，解锁时还回去

    // LogStats bookkeeping (render thread only)
    long long prevTicks_ = 0, prevMoves_ = 0;
    double prevMs_ = 0.0;
};

}  // namespace sml