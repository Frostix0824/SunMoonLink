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
        result.err = "socket() failed";
        return result;
    }
    // Short per-read timeout so a pending reply can still emit heartbeats; the overall budget
    // is enforced by the elapsed-time check in the loop below.
    DWORD tv = static_cast<DWORD>(progressEverySec > 0 ? 5000 : timeoutMs);
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));

    if (::connect(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
        result.err = "connect failed (port " + std::to_string(port) + ")";
        closesocket(s);
        return result;
    }

    const std::string req = BuildRequest(host, port, path);
    if (::send(s, req.c_str(), static_cast<int>(req.size()), 0) == SOCKET_ERROR) {
        result.err = "send failed";
        closesocket(s);
        return result;
    }

    std::string raw;
    char buf[4096];
    const auto t0 = std::chrono::steady_clock::now();
    int nextBeat = progressEverySec;
    while (true) {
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
        if (WSAGetLastError() != WSAETIMEDOUT) break;
        const int elapsedMs = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(
                                                   std::chrono::steady_clock::now() - t0).count());
        if (elapsedMs >= timeoutMs) break;
        if (progressEverySec > 0 && elapsedMs >= nextBeat * 1000) {
            std::printf("  · 还在等主机响应（已等 %d 秒，最多 %d 秒）\n", elapsedMs / 1000, timeoutMs / 1000);
            std::fflush(stdout);
            nextBeat += progressEverySec;
        }
    }
    closesocket(s);

    if (raw.empty()) {
        result.err = "empty response (timeout or closed)";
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
