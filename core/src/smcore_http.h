// Tiny HTTP GET client: plain TCP for the NVIDIA pairing steps (port 47989),
// mbedTLS for the HTTPS API (port 47984) where the client certificate is required.
#pragma once

#include <string>

namespace sml {

// 0.3-06l V6b V2：失败原因分档，调用方（重试判定）不再靠解析字符串。
// 以前只有一句 "connect failed (port 47989)"，连不上和等不到回包长得一模一样，
// 上层没法区分「连接被拒，重试也没用」和「主机没回，重试有意义」。
enum HttpStage {
    kHttpStageNone = 0,
    kHttpStageConnect = 1,
    kHttpStageSend = 2,
    kHttpStageRecv = 3,
    kHttpStageParse = 4,
};

struct HttpResponse {
    int status = 0;
    std::string body;
    std::string err;
    int stage = kHttpStageNone;   // 失败发生在哪一段（err 非空时有效）
    int sockErr = 0;              // 该段的 WSA 错误码（0 = 不是 socket 层错误）
    bool timedOut = false;        // 是否以超时结束（connect / recv 超时）

    bool Ok() const { return status == 200; }
};

// `progressEverySec > 0` prints a heartbeat to stdout while the host keeps the request pending
// (Sunshine holds the first pairing call open until someone approves the PIN in its web UI).
// 0.3-06l V6b V2：整个调用（connect + send + 各段 recv）共用一条 deadline = timeoutMs。
// connect 走非阻塞 + select，主机丢 SYN 时不再拖到系统重传超时（实测 21 秒量级）。
HttpResponse HttpGetPlain(const std::string& host, int port, const std::string& path, int timeoutMs,
                          int progressEverySec = 0);

// Self-signed host certificates are accepted (Sunshine ships one); the peer certificate is
// not verified, exactly like Moonlight pinning the cert after pairing.
HttpResponse HttpGetTls(const std::string& host, int port, const std::string& path,
                        const std::string& clientCertPem, const std::string& clientKeyPem,
                        int timeoutMs);

// Same TLS client with arbitrary method/body/extra headers (the host's web API at 47990 needs
// HTTP Basic auth and JSON bodies). `clientCertPem` may be empty for the web UI endpoints.
HttpResponse HttpTlsRequest(const std::string& host, int port, const std::string& path,
                            const std::string& clientCertPem, const std::string& clientKeyPem,
                            int timeoutMs, const std::string& method = "GET",
                            const std::string& body = std::string(),
                            const std::string& extraHeaders = std::string());

}  // namespace sml
