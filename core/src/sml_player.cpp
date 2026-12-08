#include "sml_player.h"

#include "sml_log.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
namespace sml {

namespace {
const size_t kMaxQueue = 4;  // bounded: caps latency and keeps the decoder pool healthy
}

void Player::Fatal(const std::string& msg) {
    if (fatal_) return;
    fatal_ = true;
    fatalErr_ = msg;
    LOGE("FATAL: %s", msg.c_str());
}

int Player::Run(HWND hwnd, const PlayerConfig& cfg) {
    hwnd_ = hwnd;
    cfg_ = cfg;
    startMs_ = NowMs();
    frameEvent_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);

    LOGI("================ smplayer ================");
    LOGI("file=%s loop=%d maxSeconds=%.1f maxFrames=%lld fpsOverride=%d",
         cfg_.file.c_str(), (int)cfg_.loop, cfg_.maxSeconds, cfg_.maxFrames, cfg_.fpsOverride);
    LOGI("log=%s", LogPath().c_str());

    std::string err;
    if (!OpenGraph(&err)) {
        LOGE("open failed: %s", err.c_str());
        Stop();
        return 2;
    }
    if (cfg_.fitWindowToVideo) FitWindowToVideo(vidW_, vidH_);
    UpdateTitle();

    std::string csvPath = LogPath() + ".frames.csv";
    framesCsv_ = fopen(csvPath.c_str(), "w");
    if (framesCsv_) {
        fprintf(framesCsv_, "idx,pts_s,width,height,dec_ms,pres_ms,slip_ms,dropped\n");
        LOGI("per-frame csv: %s", csvPath.c_str());
    }

    StartDecodeThread();
    timelineOriginMs_ = NowMs();
    nextIdx_ = 0;
    statWindowMs_ = NowMs();

    bool finished = false;
    while (!quit_ && !finished) {
        MSG msg;
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_QUIT) {
                quit_ = true;
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if (quit_) break;
        if (fatal_) break;
        if (!Tick()) finished = true;
        LogStats(false);
    }

    if (!fatal_ && !quit_) LOGI("playback finished normally");
    Stop();
    LOGI("================ stop: presented=%lld drops=%lld ================", presented_, drops_);
    return fatal_ ? 3 : 0;
}

bool Player::OpenGraph(std::string* err) {
    HMONITOR mon = Gpu::MonitorForWindow(hwnd_);
    if (!gpu_.Create(mon, cfg_.adapterFilter, err)) return false;
    lastAdapterLuid_ = gpu_.luid();
    if (!renderer_.Init(&gpu_, hwnd_, err)) return false;
    if (!decoder_.Open(cfg_.file, &gpu_, cfg_.fpsOverride, err)) return false;
    fps_ = decoder_.fps();
    vidW_ = decoder_.width();
    vidH_ = decoder_.height();
    LOGI("graph: video %dx%d @ %.3f fps -> %s -> %s", vidW_, vidH_, fps_,
         decoder_.hwName().c_str(), renderer_.srvModeName().c_str());
    LOGI("graph: swapchain %ux%u, present sync=0 (flip, latency 1)", renderer_.clientW(),
         renderer_.clientH());
    return true;
}

void Player::CloseGraph() {
    decoder_.Close();
    renderer_.Shutdown();
    gpu_.Destroy();
}

void Player::StartDecodeThread() {
    decodeThread_ = std::thread([this] { DecodeLoop(); });
}

void Player::StopDecodeThread() {
    {
        std::lock_guard<std::mutex> g(mu_);
        stop_ = true;
        cvSpace_.notify_all();
        cvIdle_.notify_all();
    }
    if (decodeThread_.joinable()) decodeThread_.join();
}

void Player::Stop() {
    if (stopped_) return;
    stopped_ = true;
    quit_ = true;
    StopDecodeThread();
    {
        std::lock_guard<std::mutex> g(mu_);
        for (auto& q : queue_) Decoder::ReleaseFrame(q.f);
        queue_.clear();
        for (auto* f : retired_) Decoder::ReleaseFrame(f);
        retired_.clear();
    }
    LogStats(true);
    CloseGraph();
    if (framesCsv_) {
        fclose(framesCsv_);
        framesCsv_ = nullptr;
    }
    if (frameEvent_) {
        CloseHandle(frameEvent_);
        frameEvent_ = nullptr;
    }
}

void Player::DecodeLoop() {
    LOGI("decode thread up");
    while (true) {
        std::unique_lock<std::mutex> lk(mu_);
        cvSpace_.wait(lk, [&] {
            return stop_ || rebuildReq_ != rebuildApplied_ || queue_.size() < kMaxQueue;
        });
        if (stop_) break;

        if (rebuildReq_ != rebuildApplied_) {
            const int req = rebuildReq_;
            // Drop our references to the dying device before the main thread frees it.
            decoder_.Close();
            rebuildApplied_ = req;
            cvIdle_.notify_all();
            cvIdle_.wait_for(lk, std::chrono::seconds(3),
                             [&] { return stop_ || rebuildDone_ == req; });
            if (stop_) break;
            lk.unlock();

            std::string err;
            if (!decoder_.Open(cfg_.file, &gpu_, cfg_.fpsOverride, &err)) {
                Fatal("decoder reopen after rebuild failed: " + err);
                break;
            }
            {
                std::lock_guard<std::mutex> g(mu_);
                fps_ = decoder_.fps();
                vidW_ = decoder_.width();
                vidH_ = decoder_.height();
                needTimelineReset_ = true;
            }
            LOGI("decode thread resumed on the rebuilt device");
            continue;
        }
        lk.unlock();

        std::string err;
        double decMs = 0.0;
        AVFrame* f = decoder_.Next(&err, &decMs);

        if (!f) {
            if (!err.empty()) {
                Fatal("decode: " + err);
                break;
            }
            if (cfg_.loop) {
                decoder_.Close();
                std::string rerr;
                if (!decoder_.Open(cfg_.file, &gpu_, cfg_.fpsOverride, &rerr)) {
                    Fatal("loop restart failed: " + rerr);
                    break;
                }
                {
                    std::lock_guard<std::mutex> g(mu_);
                    for (auto& q : queue_) Decoder::ReleaseFrame(q.f);
                    queue_.clear();
                    fps_ = decoder_.fps();
                    vidW_ = decoder_.width();
                    vidH_ = decoder_.height();
                    needTimelineReset_ = true;
                }
                LOGI("end of stream -> looping");
                continue;
            }
            {
                std::lock_guard<std::mutex> g(mu_);
                eofDone_ = true;
            }
            cvSpace_.notify_all();
            LOGI("end of stream (decoder drained)");
            break;
        }

        QueuedFrame qf;
        qf.f = f;
        qf.w = f->width;
        qf.h = f->height;
        qf.pts = decoder_.PtsSeconds(f);
        qf.decMs = decMs;

        {
            std::lock_guard<std::mutex> g(mu_);
            if (presented_ == 0) {
                // The pacing rate is only known once the first frame is decoded (raw Annex-B
                // has no timestamps, so we take it from the SPS).
                const double dfps = decoder_.fps();
                if (dfps > 1.0 && fabs(dfps - fps_) > 0.01) {
                    LOGI("pacing fps set from the stream: %.3f", dfps);
                    fps_ = dfps;
                    timelineOriginMs_ = NowMs();
                    nextIdx_ = 0;
                }
            }
            queue_.push_back(qf);
            vidW_ = qf.w;
            vidH_ = qf.h;
            lastDecMs_ = decMs;
            statDecSum_ += decMs;
            statDecMax_ = (std::max)(statDecMax_, decMs);
        }
        SetEvent(frameEvent_);
        cvSpace_.notify_all();
    }
    LOGI("decode thread down");
}

void Player::DeferRelease(AVFrame* f) {
    if (!f) return;
    std::lock_guard<std::mutex> g(mu_);
    retired_.push_back(f);
    while (retired_.size() > 2) {
        AVFrame* old = retired_.front();
        retired_.erase(retired_.begin());
        Decoder::ReleaseFrame(old);
    }
}

void Player::WaitForEvent(double ms) {
    DWORD timeout = (DWORD)(ms < 1.0 ? 1.0 : (ms > 30.0 ? 30.0 : ms));
    HANDLE h[1] = {frameEvent_};
    MsgWaitForMultipleObjects(1, h, FALSE, timeout, QS_ALLINPUT);
}

bool Player::Tick() {
    if (needTimelineReset_) {
        needTimelineReset_ = false;
        timelineOriginMs_ = NowMs();
        nextIdx_ = 0;
    }
    if (resizeDirty_) resizeDirty_ = false;
    if (moveDirty_) {
        moveDirty_ = false;
        CheckAdapterMove();
    }

    std::string lostWhy;
    if (gpu_.dev() && gpu_.Lost(&lostWhy)) {
        LOGW("DXGI device lost (%s) -> rebuild", lostWhy.c_str());
        needRebuild_ = true;
    }
    if (needRebuild_) {
        needRebuild_ = false;
        RebuildNow();
        if (fatal_) return true;  // Run loop bails out on fatal_
    }

    if (cfg_.maxSeconds > 0.0 && (NowMs() - startMs_) >= cfg_.maxSeconds * 1000.0) {
        LOGI("stop: reached %.1f s limit", cfg_.maxSeconds);
        return false;
    }
    if (cfg_.maxFrames > 0 && presented_ >= cfg_.maxFrames) {
        LOGI("stop: reached %lld presented frames", cfg_.maxFrames);
        return false;
    }

    if (cfg_.childMode || cfg_.overlayMode) {
        if (UpdateEmbedGeometry()) return true;
        if (quit_) return true;
    }

    // Minimized first: the client area is 0x0 here, so the swapchain sync would bail out
    // early and the timeline would never be frozen -> a multi-second catch-up burst on restore.
    if (IsIconic(hwnd_)) {
        timelineOriginMs_ = NowMs() - (double)nextIdx_ * frameMs();
        Sleep(10);
        return true;
    }

    bool skipped = false;
    std::string rerr;
    if (!renderer_.SyncToClientArea(&skipped, &rerr)) {
        LOGW("renderer not ready (%s), retrying", rerr.empty() ? "?" : rerr.c_str());
        Sleep(5);
        return true;
    }
    if (skipped) {
        timelineOriginMs_ = NowMs() - (double)nextIdx_ * frameMs();
        Sleep(10);
        return true;
    }

    QueuedFrame qf;
    {
        std::lock_guard<std::mutex> g(mu_);
        if (queue_.empty()) {
            if (eofDone_) {
                LOGI("end of stream, all frames presented");
                return false;
            }
        } else {
            qf = queue_.front();
        }
    }
    if (!qf.f) {
        WaitForEvent(30);
        return true;
    }

    const double now = NowMs();
    const double target = timelineOriginMs_ + (double)nextIdx_ * frameMs();
    const double slip = now - target;

    size_t qsize = 0;
    {
        std::lock_guard<std::mutex> g(mu_);
        qsize = queue_.size();
    }

    // Big stall (minimize, lock screen, device rebuild): re-anchor the clock instead of
    // dropping a whole burst of frames. Small jitter still drops a frame here and there.
    if (slip > 250.0) {
        timelineOriginMs_ = now - (double)nextIdx_ * frameMs();
        LOGW("timeline re-anchored: was %.0f ms late (stall), resume from here", slip);
        return true;
    }
    if (slip > frameMs() * 1.5 && qsize > 1) {
        std::lock_guard<std::mutex> g(mu_);
        if (!queue_.empty()) queue_.pop_front();
        cvSpace_.notify_all();
        if (framesCsv_) {
            fprintf(framesCsv_, "%lld,%.3f,%d,%d,%.2f,0.00,%.2f,1\n", nextIdx_, qf.pts, qf.w,
                    qf.h, qf.decMs, slip);
        }
        Decoder::ReleaseFrame(qf.f);
        ++nextIdx_;
        ++drops_;
        ++statDrops_;
        return true;
    }
    if (slip < -0.5) {
        WaitForEvent(-slip);
        return true;
    }

    PresentFrame(qf);
    return true;
}

void Player::PresentFrame(const QueuedFrame& qf) {
    ID3D11Texture2D* tex = (ID3D11Texture2D*)qf.f->data[0];
    const int slice = (int)(intptr_t)qf.f->data[1];
    if (!tex) {
        std::lock_guard<std::mutex> g(mu_);
        if (!queue_.empty()) queue_.pop_front();
        Decoder::ReleaseFrame(qf.f);
        ++nextIdx_;
        return;
    }

    const ColorParams cp =
        ColorParams::FromFrame(qf.f->colorspace, qf.f->color_range, qf.h);
    if (cp.name != lastColorName_) {
        lastColorName_ = cp.name;
        LOGI("color: %s (colorspace=%d range=%d, %dx%d)", cp.name, qf.f->colorspace,
             qf.f->color_range, qf.w, qf.h);
    }

    renderer_.WaitForFrameSlot(30);
    const double t0 = NowMs();
    std::string err;
    if (!renderer_.Render(tex, slice, qf.w, qf.h, cp, &err)) {
        Fatal("render: " + err);
        return;
    }

    // Dump BEFORE Present: after Present the back buffer index flips and buffer 0 holds the
    // previous frame, so a post-Present dump would not show what this frame presented.
    if ((presented_ + 1) == (unsigned long long)cfg_.dumpAtFrame &&
        (!cfg_.dumpPath.empty() || !cfg_.dumpBackPath.empty())) {
        std::string derr;
        if (!cfg_.dumpPath.empty()) {
            if (renderer_.DumpConvBmp(cfg_.dumpPath.c_str(), &derr))
                LOGI("debug dump written: %s", cfg_.dumpPath.c_str());
            else
                LOGE("debug dump failed: %s", derr.c_str());
        }
        if (!cfg_.dumpBackPath.empty()) {
            if (renderer_.DumpBackBmp(cfg_.dumpBackPath.c_str(), &derr))
                LOGI("debug back-buffer dump written: %s", cfg_.dumpBackPath.c_str());
            else
                LOGE("debug back-buffer dump failed: %s", derr.c_str());
        }
    }

    HRESULT hr = renderer_.Present();
    const double presMs = NowMs() - t0;

    {
        std::lock_guard<std::mutex> g(mu_);
        if (!queue_.empty()) queue_.pop_front();
        ++presented_;
        ++nextIdx_;
    }
    cvSpace_.notify_all();
    DeferRelease(qf.f);

    lastPresMs_ = presMs;
    statPresSum_ += presMs;
    statPresMax_ = (std::max)(statPresMax_, presMs);
    ++statFrames_;
    lastTargetDeltaMs_ = NowMs() - (timelineOriginMs_ + (double)(nextIdx_ - 1) * frameMs());
    if (framesCsv_) {
        fprintf(framesCsv_, "%lld,%.3f,%d,%d,%.2f,%.2f,%.2f,0\n", nextIdx_ - 1, qf.pts, qf.w,
                qf.h, qf.decMs, presMs, lastTargetDeltaMs_);
    }

    if (FAILED(hr) && hr != DXGI_STATUS_OCCLUDED) {
        if (hr == DXGI_ERROR_DEVICE_REMOVED || hr == DXGI_ERROR_DEVICE_RESET ||
            hr == DXGI_ERROR_DEVICE_HUNG) {
            LOGW("Present: %s -> device rebuild", HrText(hr).c_str());
            needRebuild_ = true;
        } else if (hr == E_INVALIDARG || hr == DXGI_ERROR_INVALID_CALL) {
            // Back-buffer/swapchain state is bad. Rate limited full swapchain rebuild.
            if (NowMs() - lastSwapRebuildMs_ > 500.0) {
                lastSwapRebuildMs_ = NowMs();
                LOGW("Present: %s -> swapchain rebuild", HrText(hr).c_str());
                std::string e2;
                renderer_.RecreateSwapChain(&e2);
            }
        } else {
            LOGW("Present: %s (continuing)", HrText(hr).c_str());
        }
    }
}

void Player::RebuildNow() {
    LOGW("rebuilding GPU + renderer + decoder");
    std::unique_lock<std::mutex> lk(mu_);
    const int req = ++rebuildReq_;
    cvSpace_.notify_all();
    const bool idle = cvIdle_.wait_for(lk, std::chrono::seconds(3),
                                       [&] { return rebuildApplied_ == req || stop_; });
    if (!idle) LOGW("decode thread did not acknowledge rebuild within 3s");
    for (auto& q : queue_) Decoder::ReleaseFrame(q.f);
    queue_.clear();
    for (auto* f : retired_) Decoder::ReleaseFrame(f);
    retired_.clear();
    lk.unlock();

    renderer_.Shutdown();
    gpu_.Destroy();

    std::string err;
    HMONITOR mon = Gpu::MonitorForWindow(hwnd_);
    bool ok = gpu_.Create(mon, cfg_.adapterFilter, &err);
    if (ok) {
        lastAdapterLuid_ = gpu_.luid();
        ok = renderer_.Init(&gpu_, hwnd_, &err);
    }

    lk.lock();
    timelineOriginMs_ = NowMs();
    nextIdx_ = 0;
    rebuildDone_ = req;
    cvIdle_.notify_all();
    lk.unlock();

    if (!ok) {
        Fatal("device rebuild failed: " + err);
        return;
    }
    if (!Gpu::AdapterDrivesMonitor(gpu_.factory(), gpu_.luid(), mon)) {
        adapterMoveDisabled_ = true;
        LOGW("new adapter does not own the window's monitor; disabling auto adapter switching");
    }
    LOGI("device rebuilt ok on \"%s\"", gpu_.adapterName().c_str());
}

void Player::SetSlotRect(int x, int y, int w, int h) {
    std::lock_guard<std::mutex> g(slotMu_);
    slotX_ = x;
    slotY_ = y;
    slotW_ = w;
    slotH_ = h;
    slotSet_ = true;
}

// Embed geometry: keep our window exactly on top of the host's slot rect, re-read every frame.
// Two modes:
//   overlayMode -> our window is a borderless OWNED top-level window, so we position it in
//                  SCREEN pixels (host client origin + slot offset). This is what works over
//                  Electron, whose top-level window has no redirection surface for children.
//   childMode   -> our window is a WS_CHILD, positions are host-client pixels.
bool Player::UpdateEmbedGeometry() {
    if (!cfg_.hostParent || !IsWindow(cfg_.hostParent)) {
        if (!hostGone_) {
            hostGone_ = true;
            LOGE("host window 0x%llX no longer exists -> shutting down",
                 (unsigned long long)(uintptr_t)cfg_.hostParent);
            PostMessageW(hwnd_, WM_CLOSE, 0, 0);
        }
        return true;
    }

    RECT pc{};
    GetClientRect(cfg_.hostParent, &pc);
    const int cw = (int)(pc.right - pc.left);
    const int ch = (int)(pc.bottom - pc.top);
    const bool hostHidden = IsIconic(cfg_.hostParent) || cw <= 0 || ch <= 0;

    if (hostHidden) {
        // Host minimized: freeze the timeline and, in overlay mode, disappear with it.
        timelineOriginMs_ = NowMs() - (double)nextIdx_ * frameMs();
        if (cfg_.overlayMode && !hiddenWithHost_) {
            hiddenWithHost_ = true;
            ShowWindow(hwnd_, SW_HIDE);
            LOGI("host minimized -> overlay hidden");
        }
        Sleep(10);
        return true;
    }
    if (cfg_.overlayMode && hiddenWithHost_) {
        hiddenWithHost_ = false;
        ShowWindow(hwnd_, SW_SHOWNOACTIVATE);
        LOGI("host restored -> overlay shown");
    }

    // Client origin in absolute screen pixels: needed for monitor/adapter checks, the log,
    // and the whole overlay placement.
    POINT org{0, 0};
    MapWindowPoints(cfg_.hostParent, nullptr, &org, 1);
    HMONITOR mon = MonitorFromPoint(org, MONITOR_DEFAULTTONEAREST);
    if (mon != lastHostMon_) {
        lastHostMon_ = mon;
        LOGI("host client origin now at screen (%ld,%ld), monitor 0x%p -> re-check adapter",
             (long)org.x, (long)org.y, (void*)mon);
        moveDirty_ = true;
    }

    const unsigned dpi = GetDpiForWindow(cfg_.hostParent);
    if (dpi != lastHostDpi_) {
        lastHostDpi_ = dpi;
        LOGI("host dpi=%u (scale %u%%)", dpi, dpi * 100u / 96u);
    }

    int sx = 0, sy = 0, w = 0, h = 0;
    {
        std::lock_guard<std::mutex> g(slotMu_);
        if (!slotSet_) return false;  // no target rect yet: stay where we are
        sx = slotX_;
        sy = slotY_;
        w = slotW_;
        h = slotH_;
    }
    // 1:1 by contract: the page already hands us PHYSICAL pixels (its CSS rect scaled by
    // devicePixelRatio), and the host only supplies the client-area screen origin. We must
    // NOT apply any DPI factor of our own here -- multiplying again is exactly what pushed
    // the picture outside the window at 125% / 150%.
    const int pageX = sx, pageY = sy, pageW = w, pageH = h;
    if (sx < 0) sx = 0;
    if (sy < 0) sy = 0;
    if (sx > cw - 1) sx = cw - 1;
    if (sy > ch - 1) sy = ch - 1;
    bool clamped = false;
    if (w > cw - sx) { w = cw - sx; clamped = true; }
    if (h > ch - sy) { h = ch - sy; clamped = true; }
    if (w < 1) w = 1;
    if (h < 1) h = 1;

    const int putX = cfg_.overlayMode ? (int)org.x + sx : sx;
    const int putY = cfg_.overlayMode ? (int)org.y + sy : sy;

    if (putX != appliedX_ || putY != appliedY_ || w != appliedW_ || h != appliedH_) {
        // SWP_NOZORDER on purpose: move/resize only. Raising it every frame would lift the
        // picture above unrelated apps; the window's owner already keeps it above the host.
        SetWindowPos(hwnd_, nullptr, putX, putY, w, h,
                     SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOCOPYBITS | SWP_NOSENDCHANGING);
        LOGI("%s placed: %d,%d %dx%d (host client %dx%d at screen %ld,%ld, dpi %u)",
             cfg_.overlayMode ? "overlay" : "child", putX, putY, w, h, cw, ch, (long)org.x,
             (long)org.y, dpi);
        appliedX_ = putX;
        appliedY_ = putY;
        appliedW_ = w;
        appliedH_ = h;
    }

    // Self check, every 2 s, three rects side by side so a mismatch can be localised at once:
    //   page   -> what the page asked for (physical px, relative to the host client area)
    //   client -> the host client area in screen px (our only reference point)
    //   ours   -> what our own window really is on screen
    const double checkMs = NowMs();
    if (checkMs - lastRectCheckMs_ >= 2000.0) {
        lastRectCheckMs_ = checkMs;
        RECT wr{};
        GetWindowRect(hwnd_, &wr);
        LOGI("rectcheck page=(%d,%d %dx%d) client=(%ld,%ld %dx%d) ours=(%ld,%ld %dx%d) expect=(%d,%d) %s",
             pageX, pageY, pageW, pageH, (long)org.x, (long)org.y, cw, ch, (long)wr.left,
             (long)wr.top, (int)(wr.right - wr.left), (int)(wr.bottom - wr.top), putX, putY,
             clamped ? "CLAMPED" : "ok");
    }
    return false;
}

void Player::CheckAdapterMove() {
    if (adapterMoveDisabled_ || !gpu_.factory() || !gpu_.dev()) return;
    if (NowMs() - lastAdapterCheckMs_ < 500.0) return;
    lastAdapterCheckMs_ = NowMs();
    HMONITOR mon = Gpu::MonitorForWindow(hwnd_);
    if (Gpu::AdapterDrivesMonitor(gpu_.factory(), gpu_.luid(), mon)) return;
    LOGW("window is now on a monitor owned by another adapter -> rebuild there");
    needRebuild_ = true;
}

bool Player::FitWindowToVideo(int vw, int vh) {
    if (vw <= 0 || vh <= 0) return false;
    HMONITOR mon = Gpu::MonitorForWindow(hwnd_);
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    if (!GetMonitorInfoW(mon, &mi)) return false;
    const int availW = mi.rcWork.right - mi.rcWork.left;
    const int availH = mi.rcWork.bottom - mi.rcWork.top;
    const double fitW = availW * 0.92;
    const double fitH = availH * 0.92;
    double scale = 1.0;
    if (vw > fitW) scale = fitW / vw;
    if (vh > fitH) scale = (std::min)(scale, fitH / vh);
    int cw = (int)(vw * scale + 0.5);
    int ch = (int)(vh * scale + 0.5);
    if (cw < 320) cw = 320;
    if (ch < 240) ch = 240;

    RECT rc{0, 0, cw, ch};
    const DWORD style = (DWORD)GetWindowLongPtrW(hwnd_, GWL_STYLE);
    const DWORD exStyle = (DWORD)GetWindowLongPtrW(hwnd_, GWL_EXSTYLE);
    AdjustWindowRectExForDpi(&rc, style, FALSE, exStyle, GetDpiForWindow(hwnd_));
    const int ww = rc.right - rc.left;
    const int wh = rc.bottom - rc.top;
    const int x = mi.rcWork.left + (availW - ww) / 2;
    const int y = mi.rcWork.top + (availH - wh) / 2;
    SetWindowPos(hwnd_, nullptr, x, y, ww, wh, SWP_NOZORDER | SWP_NOACTIVATE);
    LOGI("window fitted: video %dx%d -> client %dx%d (scale %.3f, dpi %u)", vw, vh, cw, ch,
         scale, GetDpiForWindow(hwnd_));
    return true;
}

void Player::LogStats(bool force) {
    const double now = NowMs();
    const double elapsed = now - statWindowMs_;
    if (!force && elapsed < 1000.0) return;
    if (statFrames_ == 0 && statDrops_ == 0 && !force) {
        size_t q = 0;
        {
            std::lock_guard<std::mutex> g(mu_);
            q = queue_.size();
        }
        LOGI("stat t=%.1fs idle (queue=%zu%s)", (now - startMs_) / 1000.0, q,
             eofDone_ ? ", eof" : "");
        statWindowMs_ = now;
        return;
    }
    const double fps = elapsed > 0 ? statFrames_ * 1000.0 / elapsed : 0.0;
    const double decAvg = statFrames_ ? statDecSum_ / statFrames_ : 0.0;
    const double presAvg = statFrames_ ? statPresSum_ / statFrames_ : 0.0;
    size_t q = 0;
    {
        std::lock_guard<std::mutex> g(mu_);
        q = queue_.size();
    }
    LOGI("stat t=%.1fs fps=%.1f frames=%lld dec_avg=%.2fms dec_max=%.2fms pres_avg=%.2fms "
         "pres_max=%.2fms drop=%lld total_drop=%lld queue=%zu vram_frames=%d",
         (now - startMs_) / 1000.0, fps, statFrames_, decAvg, statDecMax_, presAvg, statPresMax_,
         statDrops_, drops_, q, decoder_.poolSize());
    statWindowMs_ = now;
    statFrames_ = 0;
    statDrops_ = 0;
    statDecSum_ = 0.0;
    statDecMax_ = 0.0;
    statPresSum_ = 0.0;
    statPresMax_ = 0.0;
    UpdateTitle();
}

void Player::UpdateTitle() {
    wchar_t buf[256];
    int w = 0, h = 0;
    {
        std::lock_guard<std::mutex> g(mu_);
        w = vidW_;
        h = vidH_;
    }
    swprintf_s(buf, L"SunMoonLink smplayer | %dx%d @ %.1f fps | dec %.2fms | pres %.2fms | drop %lld",
               w, h, fps_, lastDecMs_, lastPresMs_, drops_);
    SetWindowTextW(hwnd_, buf);
}

}  // namespace sml
