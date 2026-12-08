// Tiny HTTP GET client: plain TCP for the NVIDIA pairing steps (port 47989),
// mbedTLS for the HTTPS API (port 47984) where the client certificate is required.
#pragma once

#include <string>

namespace sml {

struct HttpResponse {
    int status = 0;
    std::string body;
    std::string err;

    bool Ok() const { return status == 200; }
};

// `progressEverySec > 0` prints a heartbeat to stdout while the host keeps the request pending
// (Sunshine holds the first pairing call open until someone approves the PIN in its web UI).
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
