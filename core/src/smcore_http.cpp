#include "smcore_http.h"

#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>

#include <mbedtls/ctr_drbg.h>
#include <mbedtls/entropy.h>
#include <mbedtls/net_sockets.h>
#include <mbedtls/pk.h>
#include <mbedtls/ssl.h>
#include <mbedtls/x509_crt.h>

#include <winsock2.h>
#include <ws2tcpip.h>

namespace sml {
namespace {

bool g_wsa = false;
void EnsureWsa() {
    if (g_wsa) return;
    WSADATA d;
    WSAStartup(MAKEWORD(2, 2), &d);
    g_wsa = true;
}

std::string BuildRequest(const std::string& host, int port, const std::string& path) {
    std::string req;
    req.append("GET ").append(path).append(" HTTP/1.1\r\n");
    req.append("Host: ").append(host).append(":").append(std::to_string(port)).append("\r\n");
    req.append("User-Agent: SunMoonLink/smcore\r\n");
    req.append("Accept: */*\r\n");
    req.append("Connection: close\r\n");
    req.append("\r\n");
    return req;
}

// Splits an HTTP/1.x response into status code and body (handles chunked + content-length).
// True once the raw buffer holds a complete HTTP message. The host keeps the pairing connection
// open while it waits for our next step, so "wait for EOF" would deadlock: we must stop as soon
// as Content-Length / chunked says the message is done.
bool ResponseComplete(const std::string& raw) {
    const size_t hdrEnd = raw.find("\r\n\r\n");
    if (hdrEnd == std::string::npos) return false;

    const std::string headers = raw.substr(0, hdrEnd);
    const std::string body = raw.substr(hdrEnd + 4);

    size_t sp = headers.find(' ');
    if (sp == std::string::npos) return false;
    const int status = std::atoi(headers.c_str() + sp + 1);
    if (status == 204 || status == 304) return true;

    std::string lower = headers;
    for (auto& c : lower) c = static_cast<char>(::tolower(static_cast<unsigned char>(c)));

    if (lower.find("transfer-encoding: chunked") != std::string::npos) {
        // The terminating zero-length chunk is "\r\n0\r\n\r\n" (possibly with a trailer).
        const size_t last = body.rfind("\r\n0\r\n");
        if (last == std::string::npos) return false;
        const size_t after = last + 5;
        return body.compare(after, 2, "\r\n") == 0 || body.size() == after;
    }

    const size_t cl = lower.find("content-length:");
    if (cl != std::string::npos) {
        const long long want = std::atoll(lower.c_str() + cl + 15);
        return static_cast<long long>(body.size()) >= want;
    }

    // Sunshine/Apollo replies to the pairing requests without Content-Length and keeps the
    // connection open, but every one of those bodies is a complete <root>...</root> document.
    std::string trimmed = body;
    while (!trimmed.empty() && (trimmed.back() == '\r' || trimmed.back() == '\n' || trimmed.back() == ' ')) {
        trimmed.pop_back();
    }
    if (trimmed.size() >= 7 && trimmed.compare(trimmed.size() - 7, 7, "</root>") == 0) return true;
    return false;
}

HttpResponse ParseResponse(const std::string& raw) {
    HttpResponse r;
    const size_t hdrEnd = raw.find("\r\n\r\n");
    if (hdrEnd == std::string::npos) {
        r.err = "malformed HTTP response (no header terminator)";
        return r;
    }
    std::string headers = raw.substr(0, hdrEnd);
    std::string body = raw.substr(hdrEnd + 4);

    size_t sp = headers.find(' ');
    if (sp != std::string::npos) {
        r.status = std::atoi(headers.c_str() + sp + 1);
    }

    bool chunked = false;
    long long contentLength = -1;
    std::string lower = headers;
    for (auto& c : lower) c = static_cast<char>(::tolower(static_cast<unsigned char>(c)));
    if (lower.find("transfer-encoding: chunked") != std::string::npos) chunked = true;
    size_t cl = lower.find("content-length:");
    if (cl != std::string::npos) contentLength = std::atoll(lower.c_str() + cl + 15);

    if (chunked) {
        std::string decoded;
        size_t pos = 0;
        while (pos < body.size()) {
            size_t eol = body.find("\r\n", pos);
            if (eol == std::string::npos) break;
            long len = std::strtol(body.c_str() + pos, nullptr, 16);
            pos = eol + 2;
            if (len <= 0) break;
            if (pos + static_cast<size_t>(len) > body.size()) break;
            decoded.append(body, pos, static_cast<size_t>(len));
            pos += static_cast<size_t>(len) + 2;
        }
        r.body = decoded;
    } else if (contentLength >= 0 && static_cast<size_t>(contentLength) <= body.size()) {
        r.body = body.substr(0, static_cast<size_t>(contentLength));
    } else {
        r.body = body;
    }
    return r;
}

}  // namespace

namespace {

// 0.3-06l V6b V2：connect / send / recv 三段共用一条 deadline 的工具。
// 返回值单位毫秒，已经过期就给 0（调用方按「预算用完」处理，不再等）。
long long MsLeftUntil(const std::chrono::steady_clock::time_point& deadline) {
    const long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                             deadline - std::chrono::steady_clock::now()).count();
    return ms > 0 ? ms : 0;
}

// 把 WSA 错误码翻成能直接判类型的一句话。四个关键字固定：connection refused / timeout /
// host unreachable / network unreachable —— 上层重试判定和日志检索都靠它们，别随便改词。
std::string SockErrText(int code) {
    switch (code) {
        case WSAECONNREFUSED: return "connection refused (WSAECONNREFUSED 10061)";
        case WSAETIMEDOUT: return "timeout (WSAETIMEDOUT 10060)";
        case WSAEHOSTUNREACH: return "host unreachable (WSAEHOSTUNREACH 10065)";
        case WSAENETUNREACH: return "network unreachable (WSAENETUNREACH 10051)";
        case WSAENETDOWN: return "network down (WSAENETDOWN 10050)";
        case WSAECONNRESET: return "connection reset (WSAECONNRESET 10054)";
        case WSAECONNABORTED: return "connection aborted (WSAECONNABORTED 10053)";
        case WSAEWOULDBLOCK: return "would block (WSAEWOULDBLOCK 10035)";
        default: return "WSA error " + std::to_string(code);
    }
}

}  // namespace

HttpResponse HttpGetPlain(const std::string& host, int port, const std::string& path, int timeoutMs,
                          int progressEverySec) {
    EnsureWsa();
    HttpResponse result;

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<unsigned short>(port));
    if (inet_pton(AF_INET, host.c_str(), &addr.sin_addr) != 1) {
        result.err = "host is not an IPv4 literal: " + host;
        return result;
    }

    SOCKET s = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) {
        result.sockErr = WSAGetLastError();
        result.err = "socket() failed: " + SockErrText(result.sockErr);
        return result;
    }

    // 整条请求共用一条 deadline：connect 用掉的时间会从后面的收发预算里扣掉。
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);

    // 0.3-06l V6b V2：阻塞 connect 没有超时 —— 主机丢 SYN 时它会一直等到系统 TCP 重传超时
    // （Windows 上 21 秒量级），把整个连接预算撑破。这里改非阻塞 connect + select。
    {
        u_long nonBlocking = 1;
        ioctlsocket(s, FIONBIO, &nonBlocking);
        const int rc = ::connect(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
        if (rc == SOCKET_ERROR) {
            const int e = WSAGetLastError();
            if (e != WSAEWOULDBLOCK) {   // 立刻失败（典型：本机网络栈直接拒绝），不用等
                result.stage = kHttpStageConnect;
                result.sockErr = e;
                result.err = "connect to " + host + ":" + std::to_string(port) + " failed: " + SockErrText(e);
                closesocket(s);
                return result;
            }
            fd_set writeSet, errSet;
            FD_ZERO(&writeSet);
            FD_ZERO(&errSet);
            FD_SET(s, &writeSet);
            FD_SET(s, &errSet);
            const long long left = MsLeftUntil(deadline);
            timeval tv{};
            tv.tv_sec = static_cast<long>(left / 1000);
            tv.tv_usec = static_cast<long>((left % 1000) * 1000);
            const int sel = select(0, nullptr, &writeSet, &errSet, &tv);
            if (sel == 0) {
                result.stage = kHttpStageConnect;
                result.timedOut = true;
                result.sockErr = WSAETIMEDOUT;
                result.err = "connect timeout after " + std::to_string(timeoutMs) + " ms (port " +
                             std::to_string(port) + ")";
                closesocket(s);
                return result;
            }
            if (sel == SOCKET_ERROR) {
                result.stage = kHttpStageConnect;
                result.sockErr = WSAGetLastError();
                result.err = "connect select failed: " + SockErrText(result.sockErr);
                closesocket(s);
                return result;
            }
            // select 说「可写或出错」都要用 SO_ERROR 定论：可写也可能是异步失败。
            int soErr = 0;
            int soLen = sizeof(soErr);
            if (getsockopt(s, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&soErr), &soLen) != 0) {
                soErr = WSAGetLastError();
            }
            if (soErr != 0) {
                result.stage = kHttpStageConnect;
                result.sockErr = soErr;
                result.timedOut = (soErr == WSAETIMEDOUT);
                result.err = "connect to " + host + ":" + std::to_string(port) + " failed: " + SockErrText(soErr);
                closesocket(s);
                return result;
            }
        }
        // 连上了：恢复阻塞语义，收发超时交给下面的 deadline 控制。
        nonBlocking = 0;
        ioctlsocket(s, FIONBIO, &nonBlocking);
    }

    const std::string req = BuildRequest(host, port, path);
    {
        size_t sent = 0;
        while (sent < req.size()) {
            long long left = MsLeftUntil(deadline);
            if (left <= 0) {
                result.stage = kHttpStageSend;
                result.timedOut = true;
                result.sockErr = WSAETIMEDOUT;
                result.err = "send timeout after " + std::to_string(timeoutMs) + " ms";
                closesocket(s);
                return result;
            }
            if (left > 60000) left = 60000;
            DWORD stv = static_cast<DWORD>(left);
            setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&stv), sizeof(stv));
            const int n = ::send(s, req.c_str() + sent, static_cast<int>(req.size() - sent), 0);
            if (n > 0) {
                sent += static_cast<size_t>(n);
                continue;
            }
            result.stage = kHttpStageSend;
            result.sockErr = WSAGetLastError();
            result.timedOut = (result.sockErr == WSAETIMEDOUT);
            result.err = "send failed: " + SockErrText(result.sockErr);
            closesocket(s);
            return result;
        }
    }

    std::string raw;
    char buf[4096];
    const auto t0 = std::chrono::steady_clock::now();
    int nextBeat = progressEverySec;
    bool recvTimedOut = false;
    int recvErr = 0;
    while (true) {
        // Short per-read timeout so a pending reply can still emit heartbeats; the overall budget
        // is enforced by the remaining-time check below (same deadline as connect).
        long long left = MsLeftUntil(deadline);
        if (left <= 0) {
            recvTimedOut = true;
            break;
        }
        if (left > 5000) left = 5000;
        DWORD rtv = static_cast<DWORD>(left < 1 ? 1 : left);
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&rtv), sizeof(rtv));

        int n = ::recv(s, buf, sizeof(buf), 0);
        if (n > 0) {
            raw.append(buf, static_cast<size_t>(n));
            if (std::getenv("SML_TRACE")) {
                const int ms = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(
                                                    std::chrono::steady_clock::now() - t0).count());
                std::printf("  [trace] recv %d B at +%dms (total %zu, complete=%d, root=%d)\n", n, ms,
                            raw.size(), ResponseComplete(raw) ? 1 : 0,
                            raw.find("</root>") != std::string::npos ? 1 : 0);
                std::fflush(stdout);
            }
            if (raw.size() > 4 * 1024 * 1024) break;
            if (ResponseComplete(raw)) break;
            continue;
        }
        if (n == 0) break;   // host closed the connection: the response is complete
        const int e = WSAGetLastError();
        if (e != WSAETIMEDOUT) {   // 连接被重置 / 主机不可达：不再是「再等等」能救的
            recvErr = e;
            break;
        }
        const int elapsedMs = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(
                                                   std::chrono::steady_clock::now() - t0).count());
        if (progressEverySec > 0 && elapsedMs >= nextBeat * 1000) {
            std::printf("  · 还在等主机响应（已等 %d 秒，最多 %d 秒）\n", elapsedMs / 1000, timeoutMs / 1000);
            std::fflush(stdout);
            nextBeat += progressEverySec;
        }
        if (MsLeftUntil(deadline) <= 0) {
            recvTimedOut = true;
            break;
        }
    }
    closesocket(s);

    if (recvErr != 0) {
        result.stage = kHttpStageRecv;
        result.sockErr = recvErr;
        result.err = "recv failed: " + SockErrText(recvErr);
        return result;
    }
    if (recvTimedOut) {
        result.stage = kHttpStageRecv;
        result.sockErr = WSAETIMEDOUT;
        result.timedOut = true;
        result.err = raw.empty()
                         ? ("recv timeout after " + std::to_string(timeoutMs) + " ms (empty response)")
                         : ("recv timeout after " + std::to_string(timeoutMs) + " ms (incomplete response, " +
                            std::to_string(raw.size()) + " B)");
        return result;
    }
    if (raw.empty()) {
        result.stage = kHttpStageRecv;
        result.err = "empty response (host closed before any data)";
        return result;
    }
    return ParseResponse(raw);
}

HttpResponse HttpGetTls(const std::string& host, int port, const std::string& path,
                        const std::string& clientCertPem, const std::string& clientKeyPem,
                        int timeoutMs) {
    return HttpTlsRequest(host, port, path, clientCertPem, clientKeyPem, timeoutMs);
}

HttpResponse HttpTlsRequest(const std::string& host, int port, const std::string& path,
                            const std::string& clientCertPem, const std::string& clientKeyPem,
                            int timeoutMs, const std::string& method, const std::string& body,
                            const std::string& extraHeaders) {
    EnsureWsa();
    HttpResponse result;

    mbedtls_net_context net;
    mbedtls_net_init(&net);
    mbedtls_ssl_context ssl;
    mbedtls_ssl_init(&ssl);
    mbedtls_ssl_config conf;
    mbedtls_ssl_config_init(&conf);
    mbedtls_entropy_context entropy;
    mbedtls_entropy_init(&entropy);
    mbedtls_ctr_drbg_context drbg;
    mbedtls_ctr_drbg_init(&drbg);
    mbedtls_x509_crt crt;
    mbedtls_x509_crt_init(&crt);
    mbedtls_pk_context key;
    mbedtls_pk_init(&key);

    const char* pers = "smcore-http";
    int rc = mbedtls_ctr_drbg_seed(&drbg, mbedtls_entropy_func, &entropy,
                                   reinterpret_cast<const unsigned char*>(pers), std::strlen(pers));
    if (rc == 0) {
        rc = mbedtls_ssl_config_defaults(&conf, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM,
                                        MBEDTLS_SSL_PRESET_DEFAULT);
    }
    if (rc == 0) {
        mbedtls_ssl_conf_authmode(&conf, MBEDTLS_SSL_VERIFY_NONE);
        mbedtls_ssl_conf_rng(&conf, mbedtls_ctr_drbg_random, &drbg);
        mbedtls_ssl_conf_read_timeout(&conf, static_cast<uint32_t>(timeoutMs));

        if (!clientCertPem.empty() && !clientKeyPem.empty()) {
            rc = mbedtls_x509_crt_parse(&crt, reinterpret_cast<const unsigned char*>(clientCertPem.c_str()),
                                        clientCertPem.size() + 1);
            if (rc == 0) {
                rc = mbedtls_pk_parse_key(&key, reinterpret_cast<const unsigned char*>(clientKeyPem.c_str()),
                                          clientKeyPem.size() + 1, nullptr, 0,
                                          mbedtls_ctr_drbg_random, &drbg);
            }
            if (rc == 0) {
                rc = mbedtls_ssl_conf_own_cert(&conf, &crt, &key);
            }
        }
    }
    if (rc == 0) {
        char portStr[16];
        std::snprintf(portStr, sizeof(portStr), "%d", port);
        rc = mbedtls_net_connect(&net, host.c_str(), portStr, MBEDTLS_NET_PROTO_TCP);
        if (rc != 0) result.err = "tcp connect failed (port " + std::to_string(port) + ")";
    }
    if (rc == 0) {
        rc = mbedtls_ssl_setup(&ssl, &conf);
        if (rc == 0) {
            mbedtls_ssl_set_hostname(&ssl, host.c_str());
            mbedtls_ssl_set_bio(&ssl, &net, mbedtls_net_send, mbedtls_net_recv, mbedtls_net_recv_timeout);
            while ((rc = mbedtls_ssl_handshake(&ssl)) != 0) {
                if (rc != MBEDTLS_ERR_SSL_WANT_READ && rc != MBEDTLS_ERR_SSL_WANT_WRITE) break;
            }
        }
        if (rc != 0) {
            char msg[96];
            std::snprintf(msg, sizeof(msg), "TLS handshake failed (-0x%04x)", -rc);
            result.err = msg;
        }
    }

    if (rc == 0) {
        std::string req;
        req.append(method).append(" ").append(path).append(" HTTP/1.1\r\n");
        req.append("Host: ").append(host).append(":").append(std::to_string(port)).append("\r\n");
        req.append("User-Agent: SunMoonLink/smcore\r\n");
        req.append("Accept: */*\r\n");
        req.append(extraHeaders);
        if (!body.empty() && extraHeaders.find("Content-Type") == std::string::npos) {
            req.append("Content-Type: application/json\r\n");
        }
        if (!body.empty()) req.append("Content-Length: ").append(std::to_string(body.size())).append("\r\n");
        req.append("Connection: close\r\n\r\n");
        req.append(body);
        size_t sent = 0;
        while (sent < req.size()) {
            int w = mbedtls_ssl_write(&ssl, reinterpret_cast<const unsigned char*>(req.c_str()) + sent,
                                     req.size() - sent);
            if (w == MBEDTLS_ERR_SSL_WANT_READ || w == MBEDTLS_ERR_SSL_WANT_WRITE) continue;
            if (w <= 0) {
                result.err = "TLS write failed";
                break;
            }
            sent += static_cast<size_t>(w);
        }

        std::string raw;
        if (result.err.empty()) {
            while (true) {
                unsigned char* buf = new unsigned char[4096];
                int r = mbedtls_ssl_read(&ssl, buf, 4096);
                if (r > 0) {
                    raw.append(reinterpret_cast<char*>(buf), static_cast<size_t>(r));
                }
                delete[] buf;
                if (r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE) continue;
                if (r <= 0) {
                    if (r == MBEDTLS_ERR_SSL_TIMEOUT) result.err = "TLS read timeout";
                    break;
                }
                if (raw.size() > 4 * 1024 * 1024) break;
                if (ResponseComplete(raw)) break;
            }
        }

        if (raw.empty() && result.err.empty()) result.err = "empty TLS response";
        if (!raw.empty()) result = ParseResponse(raw);
        mbedtls_ssl_close_notify(&ssl);
    }

    mbedtls_pk_free(&key);
    mbedtls_x509_crt_free(&crt);
    mbedtls_ctr_drbg_free(&drbg);
    mbedtls_entropy_free(&entropy);
    mbedtls_ssl_config_free(&conf);
    mbedtls_ssl_free(&ssl);
    mbedtls_net_free(&net);
    return result;
}

}  // namespace sml
