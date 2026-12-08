#include "sml_decoder.h"

#include "sml_gpu.h"
#include "sml_log.h"

#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstring>

namespace sml {

namespace {

int g_logLevel = AV_LOG_WARNING;

void FfmpegLogCb(void* avcl, int level, const char* fmt, va_list vl) {
    if (level > g_logLevel) return;
    char line[1024];
    vsnprintf(line, sizeof(line), fmt, vl);
    size_t n = strlen(line);
    while (n && (line[n - 1] == '\n' || line[n - 1] == '\r')) line[--n] = 0;
    LOGI("ffmpeg[%d] %s", level, line);
}

}  // namespace

std::string Decoder::AvErr(int err) {
    char buf[AV_ERROR_MAX_STRING_SIZE] = {0};
    av_strerror(err, buf, sizeof(buf));
    return std::string(buf);
}

void Decoder::ReleaseFrame(AVFrame* f) {
    if (!f) return;
    av_frame_free(&f);
}

// Software decode of one access unit, only to learn its picture size. Rare (SPS/PPS change).
bool Decoder::ProbeAuSize(const uint8_t* data, int len, int* outW, int* outH) {
    if (outW) *outW = 0;
    if (outH) *outH = 0;
    if (!data || len <= 0) return false;
    const AVCodec* dec = avcodec_find_decoder(AV_CODEC_ID_H264);
    if (!dec) return false;
    AVCodecContext* ctx = avcodec_alloc_context3(dec);
    if (!ctx) return false;
    bool ok = false;
    AVFrame* frame = av_frame_alloc();
    AVPacket* pkt = av_packet_alloc();
    if (frame && pkt && avcodec_open2(ctx, dec, nullptr) >= 0 &&
        av_new_packet(pkt, len) >= 0) {
        std::memcpy(pkt->data, data, (size_t)len);
        if (avcodec_send_packet(ctx, pkt) >= 0 &&
            avcodec_receive_frame(ctx, frame) >= 0 && frame->width > 0 && frame->height > 0) {
            if (outW) *outW = frame->width;
            if (outH) *outH = frame->height;
            ok = true;
        }
    }
    av_packet_free(&pkt);
    av_frame_free(&frame);
    avcodec_free_context(&ctx);
    return ok;
}

double Decoder::PtsSeconds(const AVFrame* f) const {
    if (!f || !fmt_ || vs_ < 0) return 0.0;
    int64_t ts = f->best_effort_timestamp;
    if (ts == AV_NOPTS_VALUE) ts = f->pts;
    if (ts == AV_NOPTS_VALUE) return 0.0;
    return (double)ts * av_q2d(fmt_->streams[vs_]->time_base);
}

AVPixelFormat Decoder::GetFormat(AVCodecContext* ctx, const AVPixelFormat* fmts) {
    (void)ctx;
    char offered[512] = {0};
    bool haveD3d11 = false;
    for (const AVPixelFormat* p = fmts; *p != AV_PIX_FMT_NONE; ++p) {
        const char* n = av_get_pix_fmt_name(*p);
        if (strlen(offered) + strlen(n ? n : "?") + 2 < sizeof(offered)) {
            strcat_s(offered, sizeof(offered), n ? n : "?");
            strcat_s(offered, sizeof(offered), " ");
        }
        if (*p == AV_PIX_FMT_D3D11) haveD3d11 = true;
    }
    LOGI("decoder offered pixel formats: %s", offered);
    if (haveD3d11) return AV_PIX_FMT_D3D11;
    LOGW("decoder did not offer AV_PIX_FMT_D3D11; hardware decode is unavailable here");
    return AV_PIX_FMT_NONE;
}

bool Decoder::CreateHwDevice(std::string* err) {
    devRef_ = av_hwdevice_ctx_alloc(AV_HWDEVICE_TYPE_D3D11VA);
    if (!devRef_) {
        *err = "av_hwdevice_ctx_alloc(D3D11VA) failed (out of memory)";
        return false;
    }
    AVHWDeviceContext* dc = (AVHWDeviceContext*)devRef_->data;
    AVD3D11VADeviceContext* hwctx = (AVD3D11VADeviceContext*)dc->hwctx;
    // The device context releases these, so we add our own reference.
    hwctx->device = gpuDevice_;
    hwctx->device->AddRef();
    hwctx->device_context = gpuContext_;
    hwctx->device_context->AddRef();
    // Decoder pool must also be sampleable: that is what makes present zero-copy.
    hwctx->BindFlags = D3D11_BIND_DECODER | D3D11_BIND_SHADER_RESOURCE;
    int ret = av_hwdevice_ctx_init(devRef_);
    if (ret < 0) {
        *err = "av_hwdevice_ctx_init(D3D11VA): " + AvErr(ret);
        LOGE("%s", err->c_str());
        return false;
    }
    return true;
}

bool Decoder::CreateFramesContext(int w, int h, bool tenBit, std::string* err) {
    framesRef_ = av_hwframe_ctx_alloc(devRef_);
    if (!framesRef_) {
        *err = "av_hwframe_ctx_alloc failed";
        return false;
    }
    AVHWFramesContext* fc = (AVHWFramesContext*)framesRef_->data;
    fc->format = AV_PIX_FMT_D3D11;
    fc->sw_format = tenBit ? AV_PIX_FMT_P010 : AV_PIX_FMT_NV12;   // Main10 -> P010 (10-bit 4:2:0)
    fc->width = w;
    fc->height = h;
    // Must be > 0: FFmpeg's d3d11va decoder needs one array texture to decode into.
    poolSize_ = (w * h > 3000 * 2000) ? 20 : 24;
    fc->initial_pool_size = poolSize_;
    AVD3D11VAFramesContext* fh = (AVD3D11VAFramesContext*)fc->hwctx;
    fh->BindFlags = D3D11_BIND_DECODER | D3D11_BIND_SHADER_RESOURCE;
    fh->MiscFlags = 0;
    int ret = av_hwframe_ctx_init(framesRef_);
    if (ret < 0) {
        *err = "av_hwframe_ctx_init: " + AvErr(ret);
        LOGE("%s", err->c_str());
        av_buffer_unref(&framesRef_);
        return false;
    }
    LOGI("hw frame pool: %dx%d %s, %d slices, decoder|shader-resource", w, h,
         tenBit ? "P010(10bit)" : "NV12", poolSize_);
    return true;
}

bool Decoder::OpenCodec(Gpu* gpu, int codecId, std::string* err) {
    gpuDevice_ = gpu->dev();
    gpuContext_ = gpu->ctx();

    // libdav1d 是 FFmpeg 给 AV1 的默认首选，但它只有软件解码；支持 d3d11va 的是原生 "av1"
    // 解码器（Ada 及以后有 AV1 硬件解码单元）。所以 AV1 先按名字点名，再退回通用查找。
    const AVCodec* dec = nullptr;
    if ((AVCodecID)codecId == AV_CODEC_ID_AV1) dec = avcodec_find_decoder_by_name("av1");
    if (!dec) dec = avcodec_find_decoder((AVCodecID)codecId);
    if (!dec) {
        *err = std::string("no decoder for codec id ") + std::to_string(codecId) +
               " in this FFmpeg build";
        LOGE("%s", err->c_str());
        return false;
    }
    codec_ = avcodec_alloc_context3(dec);
    if (!codec_) {
        *err = "avcodec_alloc_context3 failed";
        return false;
    }
    codec_->thread_count = 1;  // hardware decode path is single threaded by design
    codec_->thread_type = 0;

    if (!CreateHwDevice(err)) return false;
    if (!CreateFramesContext(codedW_, codedH_, tenBit_, err)) return false;
    codec_->hw_device_ctx = av_buffer_ref(devRef_);
    codec_->hw_frames_ctx = av_buffer_ref(framesRef_);
    codec_->get_format = &Decoder::GetFormat;
    // Low delay + keep going on corrupt input (same as moonlight-qt). These must be set
    // before avcodec_open2, otherwise the decoder never sees them.
    codec_->flags |= AV_CODEC_FLAG_LOW_DELAY;
    codec_->flags |= AV_CODEC_FLAG_OUTPUT_CORRUPT;
    codec_->flags2 |= AV_CODEC_FLAG2_SHOW_ALL;
    codec_->pkt_timebase.num = 1;
    codec_->pkt_timebase.den = 90000;
    codec_->extra_hw_frames = 8;

    int ret = avcodec_open2(codec_, dec, nullptr);
    if (ret < 0) {
        *err = "avcodec_open2: " + AvErr(ret);
        LOGE("%s", err->c_str());
        return false;
    }
    codecName_ = std::string(dec->name ? dec->name : "?") +
                 (dec->long_name ? std::string(" (") + dec->long_name + ")" : "");
    hwName_ = "d3d11va (NV12, zero-copy)";

    frame_ = av_frame_alloc();
    pkt_ = av_packet_alloc();
    lastSent_ = av_packet_alloc();
    if (!frame_ || !pkt_ || !lastSent_) {
        *err = "allocation failed";
        return false;
    }
    return true;
}

bool Decoder::OpenStream(Gpu* gpu, int hintW, int hintH, AVCodecID codecId, bool tenBit,
                         std::string* err) {
    Close();
    *err = "";
    g_logLevel = getenv("SML_FFDEBUG") ? AV_LOG_DEBUG : AV_LOG_WARNING;
    av_log_set_level(g_logLevel);
    av_log_set_callback(FfmpegLogCb);

    if (hintW <= 0 || hintH <= 0) {
        *err = "stream mode needs a non-zero size hint";
        return false;
    }
    tenBit_ = tenBit;
    w_ = hintW;
    h_ = hintH;
    // H.264 codes in 16x16 macroblocks: 1080p is 1088 rows on the wire. HEVC/AV1 use CTBs but the
    // decoder derives the real size from the SPS anyway; the 16-aligned hint only sizes the pool.
    codedW_ = (hintW + 15) & ~15;
    codedH_ = (hintH + 15) & ~15;
    streamMode_ = true;

    if (!OpenCodec(gpu, codecId, err)) return false;

    fps_ = 60.0;
    LOGI("stream mode: %s %dx%d (pool %dx%d), %s", avcodec_get_name(codecId), w_, h_, codedW_,
         codedH_, hwName_.c_str());
    return true;
}

bool Decoder::FeedPacket(const uint8_t* data, int len, bool keyframe, std::string* err) {
    *err = "";
    if (!codec_ || !pkt_) {
        *err = "decoder not open";
        return false;
    }
    if (!data || len <= 0) {
        *err = "empty access unit";
        return false;
    }
    av_packet_unref(pkt_);
    if (av_new_packet(pkt_, len) < 0) {
        *err = "av_new_packet failed";
        return false;
    }
    std::memcpy(pkt_->data, data, (size_t)len);
    if (keyframe) pkt_->flags |= AV_PKT_FLAG_KEY;
    pkt_->pts = AV_NOPTS_VALUE;
    pkt_->dts = AV_NOPTS_VALUE;
    const int ret = avcodec_send_packet(codec_, pkt_);
    av_packet_unref(pkt_);
    if (ret < 0 && ret != AVERROR(EAGAIN)) {
        *err = "avcodec_send_packet: " + AvErr(ret);
        return false;
    }
    return true;
}

AVFrame* Decoder::PullFrame(std::string* err, double* decodeMs) {
    *err = "";
    *decodeMs = 0.0;
    if (!codec_) {
        *err = "decoder not open";
        return nullptr;
    }
    const double t0 = NowMs();
    int ret = avcodec_receive_frame(codec_, frame_);
    if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) {
        return nullptr;  // needs more input; not an error
    }
    if (ret < 0) {
        ++failStreak_;
        *err = "avcodec_receive_frame: " + AvErr(ret);
        return nullptr;
    }
    ++framesDecoded_;
    failStreak_ = 0;
    *decodeMs = NowMs() - t0;
    if (!CheckFirstFrame(err)) return nullptr;

    AVFrame* out = av_frame_alloc();
    if (!out) {
        *err = "av_frame_alloc failed";
        return nullptr;
    }
    av_frame_move_ref(out, frame_);
    return out;
}

bool Decoder::CheckFirstFrame(std::string* err) {
    if (checkedFirstFrame_) return true;
    checkedFirstFrame_ = true;
    if (frame_->format != AV_PIX_FMT_D3D11) {
        const char* pf = av_get_pix_fmt_name((AVPixelFormat)frame_->format);
        *err = std::string("first frame decoded as ") + (pf ? pf : "?") +
               ", not d3d11: hardware decode is NOT engaged (refusing to fake it "
               "with software decode)";
        LOGE("%s", err->c_str());
        return false;
    }
    LOGI("hardware decode ENGAGED: pix_fmt=%s, frame %dx%d",
         av_get_pix_fmt_name((AVPixelFormat)frame_->format), frame_->width, frame_->height);
    if (frame_->hw_frames_ctx) {
        AVHWFramesContext* fc = (AVHWFramesContext*)frame_->hw_frames_ctx->data;
        const char* sw = av_get_pix_fmt_name(fc->sw_format);
        LOGI("hw frames context: %dx%d, sw_format=%s, %s our pool", fc->width, fc->height,
             sw ? sw : "?",
             (framesRef_ && fc == (AVHWFramesContext*)framesRef_->data) ? "IS" : "is NOT");
    }
    return true;
}

bool Decoder::Open(const std::string& path, Gpu* gpu, int fpsOverride, std::string* err) {
    Close();
    *err = "";
    // SML_FFDEBUG=1 raises FFmpeg's own logging to debug so we can see hwaccel selection.
    g_logLevel = getenv("SML_FFDEBUG") ? AV_LOG_DEBUG : AV_LOG_WARNING;
    av_log_set_level(g_logLevel);
    av_log_set_callback(FfmpegLogCb);

    gpuDevice_ = gpu->dev();
    gpuContext_ = gpu->ctx();

    int ret = avformat_open_input(&fmt_, path.c_str(), nullptr, nullptr);
    if (ret < 0) {
        *err = "avformat_open_input(\"" + path + "\"): " + AvErr(ret);
        LOGE("%s", err->c_str());
        return false;
    }
    ret = avformat_find_stream_info(fmt_, nullptr);
    if (ret < 0) {
        *err = "avformat_find_stream_info: " + AvErr(ret);
        LOGE("%s", err->c_str());
        return false;
    }

    const AVCodec* dec = nullptr;
    vs_ = av_find_best_stream(fmt_, AVMEDIA_TYPE_VIDEO, -1, -1, &dec, 0);
    if (vs_ < 0 || !dec) {
        *err = "no decodable video stream in " + path;
        LOGE("%s", err->c_str());
        return false;
    }

    codec_ = avcodec_alloc_context3(dec);
    if (!codec_) {
        *err = "avcodec_alloc_context3 failed";
        return false;
    }
    ret = avcodec_parameters_to_context(codec_, fmt_->streams[vs_]->codecpar);
    if (ret < 0) {
        *err = "avcodec_parameters_to_context: " + AvErr(ret);
        return false;
    }
    codec_->thread_count = 1;  // hardware decode path is single threaded by design
    codec_->thread_type = 0;

    w_ = codec_->width;
    h_ = codec_->height;
    if (w_ <= 0 || h_ <= 0) {
        *err = "stream reports no frame dimensions";
        LOGE("%s", err->c_str());
        return false;
    }
    // Decoder textures must cover the *coded* size, not the display size (1080p H.264 codes
    // 1088 rows). If the container did not carry it, align to the H.264 macroblock size.
    const int alignW = (w_ + 15) & ~15;
    const int alignH = (h_ + 15) & ~15;
    codedW_ = (codec_->coded_width > alignW) ? codec_->coded_width : alignW;
    codedH_ = (codec_->coded_height > alignH) ? codec_->coded_height : alignH;

    if (!CreateHwDevice(err)) return false;
    if (!CreateFramesContext(codedW_, codedH_, tenBit_, err)) return false;
    codec_->hw_device_ctx = av_buffer_ref(devRef_);
    codec_->hw_frames_ctx = av_buffer_ref(framesRef_);
    codec_->get_format = &Decoder::GetFormat;

    ret = avcodec_open2(codec_, dec, nullptr);
    if (ret < 0) {
        *err = "avcodec_open2: " + AvErr(ret);
        LOGE("%s", err->c_str());
        return false;
    }
    if (codec_->pix_fmt != AV_PIX_FMT_D3D11) {
        // Not an error yet: FFmpeg decides the hardware format from get_format() when the
        // first frame is decoded, not at avcodec_open2(). Verified in Next().
        const char* pf = av_get_pix_fmt_name(codec_->pix_fmt);
        LOGI("decoder pix_fmt before first frame: %s (hardware format is chosen at frame 1)",
             pf ? pf : "?");
    }

    // Frame rate: raw Annex-B carries no timestamps, so pacing uses the stream rate.
    AVStream* st = fmt_->streams[vs_];
    AVRational fr = av_guess_frame_rate(fmt_, st, nullptr);
    double fps = 0.0;
    if (fpsOverride > 0) fps = fpsOverride;
    else if (codec_->framerate.num > 0 && codec_->framerate.den > 0) fps = av_q2d(codec_->framerate);
    else if (fr.num > 0 && fr.den > 0) fps = av_q2d(fr);
    if (fps < 1.0 || fps > 240.0) fps = 60.0;
    fps_ = fps;

    codecName_ = std::string(dec->name ? dec->name : "?") +
                 (dec->long_name ? std::string(" (") + dec->long_name + ")" : "");
    hwName_ = "d3d11va (NV12, zero-copy)";

    frame_ = av_frame_alloc();
    pkt_ = av_packet_alloc();
    lastSent_ = av_packet_alloc();
    if (!frame_ || !pkt_ || !lastSent_) {
        *err = "allocation failed";
        return false;
    }

    LOGI("demux: %s | video stream #%d | %s | %dx%d", path.c_str(), vs_, codecName_.c_str(), w_, h_);
    LOGI("fps: using %.3f (override=%d, codec framerate=%d/%d, guess=%d/%d)", fps_, fpsOverride,
         codec_->framerate.num, codec_->framerate.den, fr.num, fr.den);
    LOGI("decoder: %s", hwName_.c_str());
    return true;
}

void Decoder::Close() {
    if (frame_) av_frame_free(&frame_);
    if (pkt_) av_packet_free(&pkt_);
    if (lastSent_) av_packet_free(&lastSent_);
    if (codec_) {
        avcodec_free_context(&codec_);
    }
    if (framesRef_) av_buffer_unref(&framesRef_);
    if (devRef_) av_buffer_unref(&devRef_);
    if (fmt_) avformat_close_input(&fmt_);
    vs_ = -1;
    w_ = h_ = 0;
    eof_ = eofSent_ = false;
    checkedFirstFrame_ = false;
    streamMode_ = false;
    failStreak_ = 0;
    framesDecoded_ = 0;
    reconfigures_ = 0;
    gpuDevice_ = nullptr;
    gpuContext_ = nullptr;
}

bool Decoder::Reconfigure(int w, int h, std::string* err) {
    if (w <= 0 || h <= 0) {
        *err = "reconfigure with invalid dimensions";
        return false;
    }
    codedW_ = codec_->coded_width > 0 ? codec_->coded_width : w;
    codedH_ = codec_->coded_height > 0 ? codec_->coded_height : h;
    av_buffer_unref(&framesRef_);
    if (!CreateFramesContext(codedW_, codedH_, tenBit_, err)) return false;
    av_buffer_unref(&codec_->hw_frames_ctx);
    codec_->hw_frames_ctx = av_buffer_ref(framesRef_);
    avcodec_flush_buffers(codec_);
    w_ = w;
    h_ = h;
    eofSent_ = false;
    eof_ = false;
    ++reconfigures_;
    return true;
}

AVFrame* Decoder::Next(std::string* err, double* decodeMs) {
    *err = "";
    *decodeMs = 0.0;
    const double t0 = NowMs();
    if (!codec_) {
        *err = "decoder not open";
        return nullptr;
    }

    for (int guard = 0; guard < 400; ++guard) {
        int ret = avcodec_receive_frame(codec_, frame_);
        if (ret == 0) {
            ++framesDecoded_;
            failStreak_ = 0;
            *decodeMs = NowMs() - t0;

            if (!checkedFirstFrame_) {
                checkedFirstFrame_ = true;
                if (frame_->format != AV_PIX_FMT_D3D11) {
                    const char* pf = av_get_pix_fmt_name((AVPixelFormat)frame_->format);
                    *err = std::string("first frame decoded as ") + (pf ? pf : "?") +
                           ", not d3d11: hardware decode is NOT engaged (refusing to fake it "
                           "with software decode)";
                    LOGE("%s", err->c_str());
                    return nullptr;
                }
                LOGI("hardware decode ENGAGED: pix_fmt=%s, frame %dx%d",
                     av_get_pix_fmt_name((AVPixelFormat)frame_->format), frame_->width,
                     frame_->height);
                if (frame_->hw_frames_ctx) {
                    AVHWFramesContext* fc = (AVHWFramesContext*)frame_->hw_frames_ctx->data;
                    const char* sw = av_get_pix_fmt_name(fc->sw_format);
                    LOGI("hw frames context: %dx%d, sw_format=%s, %s our pool",
                         fc->width, fc->height, sw ? sw : "?",
                         (framesRef_ && fc == (AVHWFramesContext*)framesRef_->data)
                             ? "IS"
                             : "is NOT");
                }
                if (codec_->framerate.num > 0 && codec_->framerate.den > 0) {
                    const double f = av_q2d(codec_->framerate);
                    if (f >= 1.0 && f <= 240.0 && fabs(f - fps_) > 0.01) {
                        LOGI("pacing fps from stream SPS: %.3f (container said %.3f)", f, fps_);
                        fps_ = f;
                    }
                }
            }

            AVFrame* out = av_frame_alloc();
            av_frame_move_ref(out, frame_);
            return out;
        }
        if (ret == AVERROR(EAGAIN)) {
            if (eofSent_) {  // drained already: real end of stream
                eof_ = true;
                *decodeMs = NowMs() - t0;
                return nullptr;
            }
            bool gotPacket = false;
            while (!gotPacket) {
                av_packet_unref(pkt_);
                int r = av_read_frame(fmt_, pkt_);
                if (r == AVERROR_EOF) {
                    avcodec_send_packet(codec_, nullptr);
                    eofSent_ = true;
                    break;
                }
                if (r < 0) {
                    *err = "av_read_frame: " + AvErr(r);
                    eof_ = true;
                    return nullptr;
                }
                if (pkt_->stream_index != vs_) continue;
                av_packet_unref(lastSent_);
                av_packet_ref(lastSent_, pkt_);
                int sr = avcodec_send_packet(codec_, pkt_);
                if (sr < 0 && sr != AVERROR(EAGAIN)) {
                    if (codec_->width != w_ || codec_->height != h_) {
                        std::string rerr;
                        if (Reconfigure(codec_->width, codec_->height, &rerr)) {
                            LOGI("resolution change detected -> rebuilt decoder/pool to %dx%d",
                                 w_, h_);
                            avcodec_send_packet(codec_, lastSent_);
                            gotPacket = true;
                            break;
                        }
                        LOGW("reconfigure failed: %s", rerr.c_str());
                    }
                    ++failStreak_;
                    LOGW("avcodec_send_packet: %s", AvErr(sr).c_str());
                    if (failStreak_ > 60) {
                        *err = "too many decode failures: " + AvErr(sr);
                        return nullptr;
                    }
                }
                gotPacket = true;
            }
            continue;
        }
        if (ret == AVERROR_EOF) {
            eof_ = true;
            *decodeMs = NowMs() - t0;
            return nullptr;
        }

        // Decode error. The usual cause here is a mid-stream resolution change: our fixed-size
        // frame pool no longer matches the SPS.
        if (codec_->width != w_ || codec_->height != h_) {
            std::string rerr;
            if (Reconfigure(codec_->width, codec_->height, &rerr)) {
                LOGI("resolution change (decode error path) -> %dx%d", w_, h_);
                if (lastSent_) avcodec_send_packet(codec_, lastSent_);
                continue;
            }
            LOGW("reconfigure failed: %s", rerr.c_str());
        }
        ++failStreak_;
        LOGW("avcodec_receive_frame: %s", AvErr(ret).c_str());
        if (failStreak_ > 60) {
            *err = "too many decode failures: " + AvErr(ret);
            return nullptr;
        }
        continue;
    }

    *err = "decoder loop guard tripped";
    return nullptr;
}

}  // namespace sml
