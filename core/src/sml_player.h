// Playback orchestration: decode thread -> bounded frame queue -> timestamp-paced present loop.
// Owns the GPU, the renderer, the decoder, and all recovery paths (device loss, resize,
// monitor/adapter change, mid-stream resolution change).
#pragma once

#include <condition_variable>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <windows.h>

#include "sml_decoder.h"
#include "sml_gpu.h"
#include "sml_renderer.h"

namespace sml {

struct PlayerConfig {
    std::string file;
    int fpsOverride = 0;
    bool loop = false;
    double maxSeconds = 0.0;
    long long maxFrames = 0;
    std::wstring adapterFilter;
    bool verboseFrames = false;
    bool fitWindowToVideo = true;
    unsigned windowW = 1280;
    unsigned windowH = 720;
    // debug: dump the converted BGRA frame to a BMP after this many presented frames
    std::string dumpPath;
    long long dumpAtFrame = 60;
    // debug: dump the swapchain back buffer at the same frame (what Present actually shows)
    std::string dumpBackPath;

    // phase B: embed into a host window (Electron).
    //   childMode   -> WS_CHILD (does NOT work over a Chromium window: the Electron top-level
    //                  is WS_EX_NOREDIRECTIONBITMAP + DirectComposition, so native children
    //                  have no surface to draw into and are covered. Kept for reference.)
    //   overlayMode -> borderless owned top-level window pinned to the slot's screen rect
    //                  (the working path; see UpdateEmbedGeometry)
    bool childMode = false;
    bool overlayMode = false;
    HWND hostParent = nullptr;
};

class Player {
public:
    ~Player() { Stop(); }

    // Creates the graph, fits the window, then runs the message/present loop until the
    // stream ends (or a --seconds/--frames limit is hit, or the user closes the window).
    int Run(HWND hwnd, const PlayerConfig& cfg);
    void Stop();

    // Called from the window procedure.
    void OnResize() { resizeDirty_ = true; }
    void OnPositionChange() { moveDirty_ = true; }
    void RequestQuit() { quit_ = true; }

    // Child mode: where we should sit inside the host window's client area (physical px).
    // Safe to call from any thread (the Electron IPC thread calls it).
    void SetSlotRect(int x, int y, int w, int h);

private:
    struct QueuedFrame {
        AVFrame* f = nullptr;
        int w = 0;
        int h = 0;
        double pts = 0.0;
        double decMs = 0.0;
    };

    bool OpenGraph(std::string* err);
    void CloseGraph();
    void StartDecodeThread();
    void StopDecodeThread();
    void DecodeLoop();

    bool Tick();  // one present-loop iteration; false = playback finished
    void PresentFrame(const QueuedFrame& qf);
    void WaitForEvent(double ms);
    void RebuildNow();
    void CheckAdapterMove();
    bool UpdateEmbedGeometry();  // child/overlay mode: true when this tick should be skipped
    bool FitWindowToVideo(int vw, int vh);
    void LogStats(bool force);
    void UpdateTitle();
    void Fatal(const std::string& msg);
    void DeferRelease(AVFrame* f);

    double frameMs() const { return 1000.0 / (fps_ > 0 ? fps_ : 60.0); }

    HWND hwnd_ = nullptr;
    PlayerConfig cfg_;

    Gpu gpu_;
    Renderer renderer_;
    Decoder decoder_;  // touched only by the decode thread + the rebuild handshake

    // ---- shared state (guarded by mu_) ----
    std::mutex mu_;
    std::condition_variable cvSpace_;
    std::condition_variable cvIdle_;
    std::deque<QueuedFrame> queue_;
    std::vector<AVFrame*> retired_;  // presented frames, held a couple of frames longer
    bool stop_ = false;
    bool eofDone_ = false;
    bool needTimelineReset_ = false;
    bool needRebuild_ = false;
    int rebuildReq_ = 0;
    int rebuildApplied_ = 0;
    int rebuildDone_ = 0;
    double fps_ = 60.0;
    double timelineOriginMs_ = 0.0;
    long long nextIdx_ = 0;
    int vidW_ = 0;
    int vidH_ = 0;
    double lastDecMs_ = 0.0;

    std::thread decodeThread_;
    HANDLE frameEvent_ = nullptr;

    // ---- present loop only ----
    bool quit_ = false;
    bool stopped_ = false;
    bool resizeDirty_ = false;
    bool moveDirty_ = false;
    bool fatal_ = false;
    bool adapterMoveDisabled_ = false;
    std::string fatalErr_;
    std::string lastColorName_;
    double startMs_ = 0.0;

    // stats
    long long presented_ = 0;
    long long drops_ = 0;
    long long statFrames_ = 0;
    long long statDrops_ = 0;
    double statDecSum_ = 0.0;
    double statDecMax_ = 0.0;
    double statPresSum_ = 0.0;
    double statPresMax_ = 0.0;
    double statWindowMs_ = 0.0;
    double lastPresMs_ = 0.0;
    double lastTargetDeltaMs_ = 0.0;
    LUID lastAdapterLuid_{};
    double lastAdapterCheckMs_ = 0.0;
    double lastSwapRebuildMs_ = -1000.0;

    // child mode state
    std::mutex slotMu_;
    int slotX_ = 0, slotY_ = 0, slotW_ = 0, slotH_ = 0;
    bool slotSet_ = false;
    int appliedX_ = -99999, appliedY_ = -99999, appliedW_ = -1, appliedH_ = -1;
    unsigned lastHostDpi_ = 0;
    double lastRectCheckMs_ = -1000.0;  // 2 s self check: page rect / client rect / our rect
    HMONITOR lastHostMon_ = nullptr;
    bool hostGone_ = false;
    bool hiddenWithHost_ = false;

    FILE* framesCsv_ = nullptr;
};

}  // namespace sml
