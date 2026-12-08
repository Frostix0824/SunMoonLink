// T05-B: real handshake against Sunshine — HTTP(S) API + NVIDIA PIN pairing, then
// LiStartConnection. No video decoding yet: frames are counted and dropped, so this stage
// proves "negotiated + connected + stable", nothing more.
#include <windows.h>

#include "Limelight.h"
#include "smcore_crypto.h"
#include "smcore_http.h"

#include <atomic>
#include <chrono>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

using namespace sml;

static std::atomic<bool> g_quit{false};
static std::atomic<long long> g_videoFrames{0};
static std::atomic<bool> g_connected{false};
static int g_bitrate = 0;

static BOOL WINAPI CtrlHandler(DWORD type) {
    if (type == CTRL_C_EVENT || type == CTRL_BREAK_EVENT || type == CTRL_CLOSE_EVENT) {
        std::printf("\n收到中断信号，正在停止 ...\n");
        std::fflush(stdout);
        g_quit = true;
        return TRUE;
    }
    return FALSE;
}

// ------------------------------------------------------------------ helpers

static std::string XmlTag(const std::string& xml, const char* tag) {
    std::string open = std::string("<") + tag + ">";
    size_t a = xml.find(open);
    if (a == std::string::npos) return std::string();
    a += open.size();
    std::string close = std::string("</") + tag + ">";
    size_t b = xml.find(close, a);
    if (b == std::string::npos) return std::string();
    return xml.substr(a, b - a);
}

static bool XmlTagHex(const std::string& xml, const char* tag, Bytes* out) {
    std::string h = XmlTag(xml, tag);
    if (h.empty()) return false;
    return HexDecode(h, out);
}

static std::string ErrText(const HttpResponse& r) {
    if (!r.err.empty()) return r.err;
    return "HTTP " + std::to_string(r.status);
}

static std::string FormatName(int fmt) {
    switch (fmt) {
        case VIDEO_FORMAT_H264: return "H.264";
        case VIDEO_FORMAT_H265: return "HEVC";
        case VIDEO_FORMAT_H265_MAIN10: return "HEVC Main10";
        case VIDEO_FORMAT_AV1_MAIN8: return "AV1";
        case VIDEO_FORMAT_AV1_MAIN10: return "AV1 Main10";
        default: return "unknown";
    }
}

static std::string LocalAppDataDir() {
    const char* base = std::getenv("LOCALAPPDATA");
    if (!base || !*base) base = "C:\\";
    std::string dir = base;
    dir += "\\SunMoonLink";
    return dir;
}

static std::string UniqueId(const std::string& dir) {
    const std::string path = dir + "\\client.uid";
    FILE* f = std::fopen(path.c_str(), "rb");
    if (f) {
        char buf[64] = {0};
        if (std::fread(buf, 1, sizeof(buf) - 1, f) > 0) {
            std::fclose(f);
            std::string uid(buf);
            while (!uid.empty() && (uid.back() == '\n' || uid.back() == '\r' || uid.back() == ' ')) uid.pop_back();
            if (uid.size() >= 8) return uid;
        } else {
            std::fclose(f);
        }
    }
    // Persisted per-install id: Sunshine keys paired devices by uniqueid, so we must not reuse
    // Moonlight's placeholder "0123456789ABCDEF" (that would overwrite the existing pairing).
    std::string uid = RandomHex(8);
    FILE* w = std::fopen(path.c_str(), "wb");
    if (w) { std::fwrite(uid.data(), 1, uid.size(), w); std::fclose(w); }
    return uid;
}

// ------------------------------------------------------------------ callbacks

static void OnStageStarting(int stage) {
    std::printf("  [stage] %-20s ...\n", LiGetStageName(stage));
    std::fflush(stdout);
}
static void OnStageComplete(int stage) {
    std::printf("  [stage] %-20s OK\n", LiGetStageName(stage));
    std::fflush(stdout);
}
static void OnStageFailed(int stage, int errorCode) {
    std::printf("  [stage] %-20s FAILED (code %d)\n", LiGetStageName(stage), errorCode);
    std::fflush(stdout);
}
static void OnConnectionStarted(void) {
    g_connected = true;
    std::printf("\n连接已建立，等待视频流 ...\n");
    std::fflush(stdout);
}
static void OnConnectionTerminated(int errorCode) {
    g_connected = false;
    std::printf("\n连接断开 (code %d)\n", errorCode);
    std::fflush(stdout);
}
static void OnLogMessage(const char* format, ...) {
    va_list args;
    va_start(args, format);
    std::printf("    ml: ");
    std::vprintf(format, args);
    std::fflush(stdout);
    va_end(args);
}

static int DrSetup(int videoFormat, int width, int height, int redrawRate, void* /*ctx*/, int /*flags*/) {
    std::printf("\n协商结果: %dx%d %dfps %s %d kbps\n", width, height, redrawRate,
                FormatName(videoFormat).c_str(), g_bitrate);
    std::fflush(stdout);
    return 0;
}
static void DrStart(void) {}
static void DrStop(void) {}
static void DrCleanup(void) {}

// Frames are counted and released, not decoded (decoding lands in stage C).
static int DrSubmit(PDECODE_UNIT /*du*/) {
    g_videoFrames++;
    return DR_OK;
}

static int ArInit(int /*audioConfiguration*/, const POPUS_MULTISTREAM_CONFIGURATION /*opusConfig*/,
                  void* /*ctx*/, int /*flags*/) {
    return 0;
}
static void ArStart(void) {}
static void ArStop(void) {}
static void ArCleanup(void) {}
static void ArSample(char* /*data*/, int /*len*/) {}

// ------------------------------------------------------------------ server API

struct ServerInfo {
    std::string xml;
    std::string appVersion;
    std::string gfeVersion;
    std::string hostName;
    int codecModes = 0;
    bool paired = false;
    int httpsPort = 47984;
};

static ServerInfo FetchServerInfo(const std::string& host, const std::string& uid,
                                  const std::string& certPem, const std::string& keyPem) {
    ServerInfo si;
    const std::string query = "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16);

    // Plain HTTP first: it answers while unpaired and tells us the real HTTPS port.
    auto r = HttpGetPlain(host, 47989, query, 8000);
    if (!r.Ok()) {
        std::printf("  serverinfo(http) 失败: %s\n", ErrText(r).c_str());
        return si;
    }
    si.xml = r.body;

    const int httpsPort = std::atoi(XmlTag(si.xml, "HttpsPort").c_str());
    si.httpsPort = httpsPort > 0 ? httpsPort : 47984;

    // PairStatus only exists on the HTTPS endpoint (Sunshine hard-codes 0 on plain HTTP), so it
    // is read from a separate TLS call; the other fields stay from the plain response because
    // the TLS one is empty while we are still unpaired.
    if (!certPem.empty()) {
        auto t = HttpGetTls(host, si.httpsPort, query, certPem, keyPem, 8000);
        if (t.Ok()) {
            si.paired = XmlTag(t.body, "PairStatus") == "1";
        }
    }
    si.appVersion = XmlTag(si.xml, "appversion");
    si.gfeVersion = XmlTag(si.xml, "GfeVersion");
    si.hostName = XmlTag(si.xml, "hostname");
    const std::string codec = XmlTag(si.xml, "ServerCodecModeSupport");
    si.codecModes = codec.empty() ? SCM_H264 : std::atoi(codec.c_str());
    return si;
}

enum class PairOutcome { Paired, PinWrong, Failed, AlreadyInProgress };

static PairOutcome PairWithPin(const std::string& host, const std::string& uid, const Identity& id,
                               const std::string& pin, int waitMs, std::string* serverCertPemOut) {
    const std::string prefix = "/pair?uniqueid=" + uid + "&uuid=" + RandomHex(16) +
                               "&devicename=SunMoonLink&updateState=1";

    Bytes salt, saltBytes;
    if (!RandomBytes(&salt, 16)) {
        std::printf("  配对失败: 随机数生成失败\n");
        return PairOutcome::Failed;
    }
    std::string saltedPin(salt.begin(), salt.end());
    saltedPin += pin;
    Bytes hash;
    Sha256(Bytes(saltedPin.begin(), saltedPin.end()), &hash);
    unsigned char aesKey[16];
    std::memcpy(aesKey, hash.data(), 16);

    // Stage 1: hand over our certificate, receive the host certificate.
    const std::string certHex = HexEncode(Bytes(
        reinterpret_cast<const unsigned char*>(id.CertPem().data()),
        reinterpret_cast<const unsigned char*>(id.CertPem().data()) + id.CertPem().size()));
    auto r1 = HttpGetPlain(host, 47989,
                           prefix + "&phrase=getservercert&salt=" + HexEncode(salt) + "&clientcert=" + certHex,
                            waitMs, 15);   // Sunshine holds this open until the web UI approves the PIN
    if (!r1.Ok()) {
        std::printf("  配对第 1 步失败: %s\n", ErrText(r1).c_str());
        return PairOutcome::Failed;
    }
    if (r1.body.find("already exists") != std::string::npos) {
        std::printf("  配对第 1 步：主机还占着上一次没做完的配对会话（客户端被中断时会这样）\n");
        return PairOutcome::AlreadyInProgress;
    }
    const std::string statusMsg = XmlTag(r1.body, "status_message");
    if (XmlTag(r1.body, "paired") != "1") {
        std::printf("  配对第 1 步：主机拒绝（paired=0%s%s）\n",
                    statusMsg.empty() ? "" : "，", statusMsg.c_str());
        return PairOutcome::Failed;
    }
    Bytes plain;
    if (!XmlTagHex(r1.body, "plaincert", &plain) || plain.empty()) {
        if (r1.body.find("already exists") != std::string::npos) {
            std::printf("  配对第 1 步：主机还占着上一次没做完的配对会话（客户端被中断时会这样）\n");
        } else {
            std::printf("  配对第 1 步：没拿到主机证书，主机可能正在被另一台设备配对\n");
        }
        return PairOutcome::AlreadyInProgress;
    }
    *serverCertPemOut = std::string(plain.begin(), plain.end());
    std::printf("  配对第 1 步 OK：已收到主机证书\n");

    // Stage 2: prove we know the PIN (the host blocks here until someone types it in its web UI).
    Bytes challenge;
    if (!RandomBytes(&challenge, 16)) return PairOutcome::Failed;
    Bytes encChallenge;
    Aes128EcbEncrypt(aesKey, challenge, &encChallenge);
    auto r2 = HttpGetPlain(host, 47989, prefix + "&clientchallenge=" + HexEncode(encChallenge), 120000);
    if (!r2.Ok() || XmlTag(r2.body, "paired") != "1") {
        std::printf("  配对第 2 步失败：%s\n",
                    (r2.err.empty() ? std::string("主机返回失败（PIN 未输入或超时）") : r2.err).c_str());
        return PairOutcome::PinWrong;
    }
    Bytes challengeResp, decrypted;
    if (!XmlTagHex(r2.body, "challengeresponse", &challengeResp) ||
        !Aes128EcbDecrypt(aesKey, challengeResp, &decrypted) || decrypted.size() < 48) {
        std::printf("  配对第 2 步：challengeresponse 解析失败（status=%d, resp=%zu B, dec=%zu B）\n",
                    r2.status, challengeResp.size(), decrypted.size());
        std::printf("    body: %s\n", r2.body.c_str());
        return PairOutcome::Failed;
    }
    std::printf("  配对第 2 步 OK：主机已接受 PIN\n");

    // Stage 3: our response hash -> host pairing secret.
    Bytes clientSecret;
    if (!RandomBytes(&clientSecret, 16)) return PairOutcome::Failed;
    Bytes serverResponse(decrypted.begin(), decrypted.begin() + 32);
    Bytes certSig;
    if (!Identity::CertSignature(id.CertPem(), &certSig)) {
        std::printf("  配对第 3 步：读不出自己证书的签名\n");
        return PairOutcome::Failed;
    }

    Bytes resp;
    resp.assign(decrypted.begin() + 32, decrypted.begin() + 48);
    resp.insert(resp.end(), certSig.begin(), certSig.end());
    resp.insert(resp.end(), clientSecret.begin(), clientSecret.end());
    Bytes respHash, encRespHash;
    Sha256(resp, &respHash);
    Aes128EcbEncrypt(aesKey, respHash, &encRespHash);

    auto r3 = HttpGetPlain(host, 47989, prefix + "&serverchallengeresp=" + HexEncode(encRespHash), 15000);
    if (!r3.Ok() || XmlTag(r3.body, "paired") != "1") {
        std::printf("  配对第 3 步失败\n");
        return PairOutcome::Failed;
    }
    Bytes pairingSecret;
    if (!XmlTagHex(r3.body, "pairingsecret", &pairingSecret) || pairingSecret.size() <= 16) {
        std::printf("  配对第 3 步：pairingsecret 缺失\n");
        return PairOutcome::Failed;
    }
    Bytes serverSecret(pairingSecret.begin(), pairingSecret.begin() + 16);
    Bytes serverSig(pairingSecret.begin() + 16, pairingSecret.end());
    if (!Identity::VerifySha256(*serverCertPemOut, serverSecret, serverSig)) {
        std::printf("  配对第 3 步：主机签名校验失败（疑似中间人）\n");
        return PairOutcome::Failed;
    }

    // PIN check: SHA256(ourChallenge || HOST cert signature || hostSecret) == serverResponse.
    // Careful: the host hashed its OWN certificate's ASN.1 signature here (see Sunshine's
    // clientchallenge); our certificate signature is only used in the hash we send back below.
    Bytes hostCertSig;
    if (!Identity::CertSignature(*serverCertPemOut, &hostCertSig)) {
        std::printf("  配对第 3 步：读不出主机证书的签名\n");
        return PairOutcome::Failed;
    }
    Bytes expect = challenge;
    expect.insert(expect.end(), hostCertSig.begin(), hostCertSig.end());
    expect.insert(expect.end(), serverSecret.begin(), serverSecret.end());
    Bytes expectHash;
    Sha256(expect, &expectHash);
    if (expectHash != serverResponse) {
        std::printf("  配对第 3 步：PIN 不匹配（网页里输入的 PIN 和 --pin 不一致）\n");
        return PairOutcome::PinWrong;
    }

    // Stage 4: our half of the pairing secret.
    Bytes mySig;
    std::string signErr;
    if (!id.SignSha256(clientSecret, &mySig, &signErr)) {
        std::printf("  配对第 4 步：签名失败 %s\n", signErr.c_str());
        return PairOutcome::Failed;
    }
    Bytes clientPairingSecret = clientSecret;
    clientPairingSecret.insert(clientPairingSecret.end(), mySig.begin(), mySig.end());
    auto r4 = HttpGetPlain(host, 47989, prefix + "&clientpairingsecret=" + HexEncode(clientPairingSecret), 15000);
    if (!r4.Ok() || XmlTag(r4.body, "paired") != "1") {
        std::printf("  配对第 4 步失败\n");
        return PairOutcome::Failed;
    }

    // Stage 5: HTTPS confirmation (the host stored our certificate by now).
    auto r5 = HttpGetTls(host, 47984, prefix + "&phrase=pairchallenge", id.CertPem(), id.KeyPem(), 15000);
    if (!r5.Ok() || XmlTag(r5.body, "paired") != "1") {
        std::printf("  配对第 5 步失败: %s\n", ErrText(r5).c_str());
        return PairOutcome::Failed;
    }
    std::printf("  配对第 5 步 OK：主机已确认配对\n");
    return PairOutcome::Paired;
}

struct AppEntry {
    int id = 0;
    std::string name;
};

static std::vector<AppEntry> FetchAppList(const std::string& host, int httpsPort, const std::string& uid,
                                          const Identity& id) {
    std::vector<AppEntry> apps;
    auto r = HttpGetTls(host, httpsPort, "/applist?uniqueid=" + uid + "&uuid=" + RandomHex(16),
                        id.CertPem(), id.KeyPem(), 8000);
    if (!r.Ok()) {
        std::printf("  applist 失败: %s\n", ErrText(r).c_str());
        return apps;
    }
    size_t pos = 0;
    while (true) {
        size_t a = r.body.find("<App>", pos);
        if (a == std::string::npos) break;
        size_t b = r.body.find("</App>", a);
        if (b == std::string::npos) break;
        std::string block = r.body.substr(a, b - a);
        pos = b + 1;
        AppEntry e;
        e.id = std::atoi(XmlTag(block, "ID").c_str());
        e.name = XmlTag(block, "AppTitle");
        apps.push_back(e);
    }
    return apps;
}

// ------------------------------------------------------------------ streaming

// Sunshine keeps "an app is running" until someone tells it to stop; LiStopConnection alone
// leaves the host busy (and every later /launch then fails with 400). Moonlight-qt calls
// HTTPS /cancel for exactly this, so we do the same.
static bool QuitApp(const std::string& host, int httpsPort, const std::string& uid, const Identity& id,
                    bool verbose) {
    auto r = HttpGetTls(host, httpsPort, "/cancel?uniqueid=" + uid + "&uuid=" + RandomHex(16),
                        id.CertPem(), id.KeyPem(), 15000);
    const std::string code = XmlTag(r.body, "cancel");
    if (verbose) {
        std::printf("  /cancel -> status=%d cancel=%s%s\n", r.status, code.c_str(),
                    r.err.empty() ? "" : (" err=" + r.err).c_str());
        std::fflush(stdout);
    }
    return r.Ok() && code == "1";
}

static bool StartStream(const ServerInfo& si, const std::string& host, const std::string& uid,
                        const Identity& id, int requestedAppId, int width, int height, int fps,
                        int bitrate, int runSeconds) {
    int appId = requestedAppId;
    if (appId < 0) {
        auto apps = FetchAppList(host, si.httpsPort, uid, id);
        if (apps.empty()) {
            std::printf("  拿不到应用列表，退回 appid=0\n");
            appId = 0;
        } else {
            appId = -1;
            std::printf("  可用应用:\n");
            for (const auto& a : apps) {
                std::printf("    id=%-4d %s\n", a.id, a.name.c_str());
                std::string lower = a.name;
                for (auto& c : lower) c = static_cast<char>(::tolower(static_cast<unsigned char>(c)));
                if (appId < 0 && lower == "desktop") appId = a.id;
            }
            if (appId < 0) appId = apps.front().id;
        }
    }
    std::printf("  使用 appid=%d\n", appId);

    STREAM_CONFIGURATION cfg;
    LiInitializeStreamConfiguration(&cfg);
    cfg.width = width;
    cfg.height = height;
    cfg.fps = fps;
    cfg.bitrate = bitrate;
    cfg.packetSize = 1392;
    cfg.streamingRemotely = STREAM_CFG_LOCAL;   // EasyTier keeps 10.126.126.x on-link
    cfg.audioConfiguration = AUDIO_CONFIGURATION_STEREO;
    cfg.supportedVideoFormats = VIDEO_FORMAT_H264;   // T05 scope: H.264 only
    cfg.encryptionFlags = ENCFLG_ALL;
    g_bitrate = bitrate;

    // Never leave the remote-input key zeroed: the handshake would "succeed" and then quietly
    // fail validation (black picture / check failures).
    Bytes riKey, riKeyId;
    if (!RandomBytes(&riKey, 16) || !RandomBytes(&riKeyId, 4)) {
        std::printf("  随机数生成失败\n");
        return false;
    }
    std::memcpy(cfg.remoteInputAesKey, riKey.data(), 16);
    std::memset(cfg.remoteInputAesIv, 0, 16);
    std::memcpy(cfg.remoteInputAesIv, riKeyId.data(), 4);   // only the first 4 bytes, big-endian

    unsigned int keyIdHost = 0;
    keyIdHost = (static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[0])) << 24) |
                (static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[1])) << 16) |
                (static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[2])) << 8) |
                static_cast<unsigned int>(static_cast<unsigned char>(riKeyId[3]));

    const std::string launchPath = "/launch?uniqueid=" + uid + "&uuid=" + RandomHex(16) +
                                   "&appid=" + std::to_string(appId) +
                                   "&mode=" + std::to_string(width) + "x" + std::to_string(height) + "x" +
                                   std::to_string(fps) +
                                   "&additionalStates=1&sops=0" +
                                   "&rikey=" + HexEncode(riKey) +
                                   "&rikeyid=" + std::to_string(keyIdHost) +
                                   "&localAudioPlayMode=0" +
                                   "&surroundAudioInfo=" +
                                   std::to_string(SURROUNDAUDIOINFO_FROM_AUDIO_CONFIGURATION(AUDIO_CONFIGURATION_STEREO)) +
                                   "&remoteControllersBitmap=0&gcmap=0&gcpersist=1" +
                                   LiGetLaunchUrlQueryParameters();

    auto launch = HttpGetTls(host, si.httpsPort, launchPath, id.CertPem(), id.KeyPem(), 120000);
    const std::string rtspUrl = XmlTag(launch.body, "sessionUrl0");
    if (!launch.Ok()) {
        std::printf("  /launch 失败: %s\n", ErrText(launch).c_str());
        return false;
    }
    const std::string rtspNote = rtspUrl.empty() ? std::string() : ("，sessionUrl0=" + rtspUrl);
    std::printf("  /launch OK%s\n", rtspNote.c_str());
    if (rtspUrl.empty()) {
        const std::string statusMsg = XmlTag(launch.body, "status_message");
        const std::string note = statusMsg.empty() ? std::string() : ("：" + statusMsg);
        std::printf("  /launch 没有给出 RTSP 会话%s\n", note.c_str());
        if (launch.body.find("already running") != std::string::npos) {
            std::printf("  主机上还有应用没结束。加 --cancel 让主机释放，或到网页点 Stop。\n");
        }
        return false;
    }

    SERVER_INFORMATION info;
    LiInitializeServerInformation(&info);
    info.address = host.c_str();
    info.serverInfoAppVersion = si.appVersion.c_str();
    info.serverInfoGfeVersion = si.gfeVersion.empty() ? nullptr : si.gfeVersion.c_str();
    info.rtspSessionUrl = rtspUrl.empty() ? nullptr : rtspUrl.c_str();
    info.serverCodecModeSupport = si.codecModes;

    CONNECTION_LISTENER_CALLBACKS cl;
    LiInitializeConnectionCallbacks(&cl);
    cl.stageStarting = OnStageStarting;
    cl.stageComplete = OnStageComplete;
    cl.stageFailed = OnStageFailed;
    cl.connectionStarted = OnConnectionStarted;
    cl.connectionTerminated = OnConnectionTerminated;
    cl.logMessage = OnLogMessage;

    DECODER_RENDERER_CALLBACKS dr;
    LiInitializeVideoCallbacks(&dr);
    dr.setup = DrSetup;
    dr.start = DrStart;
    dr.stop = DrStop;
    dr.cleanup = DrCleanup;
    dr.submitDecodeUnit = DrSubmit;
    dr.capabilities = 0;

    AUDIO_RENDERER_CALLBACKS ar;
    LiInitializeAudioCallbacks(&ar);
    ar.init = ArInit;
    ar.start = ArStart;
    ar.stop = ArStop;
    ar.cleanup = ArCleanup;
    ar.decodeAndPlaySample = ArSample;
    ar.capabilities = 0;

    std::printf("  发起 LiStartConnection ...\n");
    std::fflush(stdout);
    int err = LiStartConnection(&info, &cfg, &cl, &dr, &ar, nullptr, 0, nullptr, 0);
    if (err != 0) {
        std::printf("\nLiStartConnection 失败: %d\n", err);
        LiStopConnection();
        return false;
    }

    const auto t0 = std::chrono::steady_clock::now();
    long long lastFrames = 0;
    int lastSec = 0;
    while (!g_quit) {
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
        const auto elapsed = std::chrono::duration_cast<std::chrono::seconds>(
                                 std::chrono::steady_clock::now() - t0).count();
        if (elapsed >= lastSec + 5) {
            const long long f = g_videoFrames.load();
            std::printf("  [%3llds] 收到 %lld 帧 (%.1f fps)%s\n", static_cast<long long>(elapsed), f,
                        (f - lastFrames) / 5.0, g_connected ? "" : "  <已断开>");
            std::fflush(stdout);
            lastFrames = f;
            lastSec = static_cast<int>(elapsed);
        }
        if (runSeconds > 0 && elapsed >= runSeconds) break;
    }

    std::printf("\n停止连接 (LiStopConnection) ...\n");
    std::fflush(stdout);
    LiStopConnection();
    // Telling the host the stream is over, otherwise it stays BUSY and the next launch is refused.
    std::printf("通知主机结束应用 (/cancel) ...\n");
    QuitApp(host, si.httpsPort, uid, id, true);
    std::printf("已停止，共收到 %lld 帧\n", g_videoFrames.load());
    return g_videoFrames.load() > 0;
}

// ------------------------------------------------------------------ main

int main(int argc, char** argv) {
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCtrlHandler(CtrlHandler, TRUE);

    std::string host;
    std::string pin = "1234";
    int width = 1920, height = 1080, fps = 60, bitrate = 20000;
    int appId = -1;
    const int secondsDefault = 180;
    int seconds = secondsDefault;
    int pairWaitSec = 120;   // how long the PIN approval may take before we give up
    bool selftest = false;
    bool cancelMode = false;

    for (int i = 1; i < argc; ++i) {
        const char* a = argv[i];
        auto next = [&]() -> std::string { return (i + 1 < argc) ? argv[++i] : std::string(); };
        if (!std::strcmp(a, "--host")) host = next();
        else if (!std::strcmp(a, "--pin")) pin = next();
        else if (!std::strcmp(a, "--width")) width = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--height")) height = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--fps")) fps = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--bitrate")) bitrate = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--appid")) appId = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--seconds")) seconds = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--pair-timeout")) pairWaitSec = std::atoi(next().c_str());
        else if (!std::strcmp(a, "--selftest")) selftest = true;
        else if (!std::strcmp(a, "--cancel")) cancelMode = true;
        else if (!std::strcmp(a, "--help") || !std::strcmp(a, "-h")) {
            std::printf("usage: smcore.exe --host <ip> [--pin 1234] [--width 1920] [--height 1080]\n"
                        "                 [--fps 60] [--bitrate 20000] [--appid N] [--seconds 180]\n"
                        "                 [--pair-timeout 120] [--selftest]\n");
            return 0;
        }
    }
    if (selftest) {
        // Offline check: AES-128-ECB round trip + SHA-256 of a known vector.
        Bytes plain(16, 0), enc, dec;
        unsigned char key[16] = {0};
        bool ok = Aes128EcbEncrypt(key, plain, &enc) && Aes128EcbDecrypt(key, enc, &dec) && dec == plain;
        const Bytes abc = {'a', 'b', 'c'};
        Bytes h;
        Sha256(abc, &h);
        std::printf("AES-128-ECB roundtrip: %s (enc=%zu B)\n", ok ? "OK" : "FAILED", enc.size());
        std::printf("SHA256(abc)          : %s\n", HexEncode(h).c_str());
        std::printf("期望                : BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD\n");
        return ok ? 0 : 1;
    }

    if (host.empty()) {
        std::printf("缺少 --host\n");
        return 1;
    }

    std::printf("smcore T05-B  host=%s pin=%s  %dx%d@%d %d kbps H.264\n", host.c_str(), pin.c_str(),
                width, height, fps, bitrate);

    const std::string dir = LocalAppDataDir();
    std::string err;
    Identity identity;
    if (!identity.LoadOrCreate(dir, &err)) {
        std::printf("客户端身份初始化失败: %s\n", err.c_str());
        return 1;
    }
    const std::string uid = UniqueId(dir);
    std::printf("  uniqueid     : %s\n", uid.c_str());
    std::printf("  身份持久化   : %s\\client.crt / client.key（下次复用同一身份，通常不用重新配对）\n\n",
                dir.c_str());

    if (cancelMode) {
        ServerInfo si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
        if (si.xml.empty()) {
            std::printf("连不上 %s 的 HTTP API (47989)\n", host.c_str());
            return 1;
        }
        const std::string state = XmlTag(
            HttpGetPlain(host, 47989, "/serverinfo?uniqueid=" + uid + "&uuid=" + RandomHex(16), 8000).body,
            "state");
        std::printf("清理前状态: %s\n", state.c_str());
        bool ok = QuitApp(host, si.httpsPort, uid, identity, true);
        std::printf("结果: %s\n", ok ? "主机已释放应用" : "主机返回失败（可能没有在跑的应用）");
        return ok ? 0 : 3;
    }

    for (int attempt = 1;; ++attempt) {
        std::printf("=== 第 %d 次尝试 ===\n", attempt);
        ServerInfo si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
        if (si.xml.empty()) {
            std::printf("连不上 %s 的 HTTP API (47989)，检查网络与端口\n", host.c_str());
        } else {
            std::printf("  主机         : %s (appversion=%s, GfeVersion=%s, codecModes=0x%x)\n",
                        si.hostName.c_str(), si.appVersion.c_str(), si.gfeVersion.c_str(), si.codecModes);
            std::printf("  已配对       : %s\n", si.paired ? "是" : "否");

            if (!si.paired) {
                std::printf("需要配对。请现在做这三步（程序会在这里最多等 %d 秒，不会静默卡住）：\n",
                            pairWaitSec);
                std::printf("  1) 浏览器打开 https://%s:47990 （证书不受信任是正常的，点\"继续访问\"）\n",
                            host.c_str());
                std::printf("  2) 用 frostix / SunMoonLink2026 登录\n");
                std::printf("  3) 左侧点 PIN，输入 %s，点授权（授权后我这边会自动继续，不用回命令行操作）\n",
                            pin.c_str());
                std::printf("（PIN 不要在命令行敲，程序自己会用 --pin 的值去配）\n\n");
                std::fflush(stdout);

                std::string serverCert;
                PairOutcome outcome = PairWithPin(host, uid, identity, pin, pairWaitSec * 1000, &serverCert);
                if (outcome == PairOutcome::AlreadyInProgress) {
                    std::printf("\n提示：主机上还挂着上一次没做完的配对请求，最长 5 分钟才会自动过期。\n"
                                "      想马上继续，就到网页的 PIN 页把那条请求取消，然后再按 R。\n");
                }
                if (outcome != PairOutcome::Paired) {
                    std::printf("\n配对未完成。做完上面三步后按 R 重试，其他键退出：");
                    std::fflush(stdout);
                    int c = std::getchar();
                    if (c == 'r' || c == 'R') { std::printf("\n"); continue; }
                    std::printf("\n");
                    LiStopConnection();
                    return 2;
                }
                std::printf("\n配对成功（被控端可能重建 RTSP 会话，属正常现象）。\n");
                si = FetchServerInfo(host, uid, identity.CertPem(), identity.KeyPem());
                std::printf("  配对后 PairStatus = %s\n\n", si.paired ? "1（已配对）" : "0（异常）");
            }

            if (!si.appVersion.empty()) {
                if (StartStream(si, host, uid, identity, appId, width, height, fps, bitrate, seconds)) return 0;
            } else {
                std::printf("  serverinfo 里没有 appversion，无法协商协议版本\n");
            }
        }

        std::printf("\n失败。按 R 重试，其他键退出：");
        std::fflush(stdout);
        int c = std::getchar();
        if (c == 'r' || c == 'R') { std::printf("\n"); continue; }
        std::printf("\n");
        LiStopConnection();
        return 3;
    }
}
