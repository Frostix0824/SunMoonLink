#include "smcore_crypto.h"

#include <cstdio>
#include <cstring>
#include <ctime>

// The certificate's ASN.1 signature bytes live in a "private" struct member in mbedTLS 3.6.
// Enabling private access here only changes member names in our translation unit, not struct layout.
#define MBEDTLS_ALLOW_PRIVATE_ACCESS 1
#include <mbedtls/aes.h>
#include <mbedtls/base64.h>
#include <mbedtls/cipher.h>
#include <mbedtls/md.h>
#include <mbedtls/pem.h>
#include <mbedtls/rsa.h>
#include <mbedtls/sha256.h>
#include <mbedtls/x509_crt.h>

#ifdef _WIN32
#include <direct.h>
#include <windows.h>
#else
#include <sys/stat.h>
#endif

namespace sml {
namespace {

mbedtls_entropy_context g_entropy;
mbedtls_ctr_drbg_context g_drbg;
bool g_rngReady = false;

bool EnsureRng() {
    if (g_rngReady) return true;
    mbedtls_entropy_init(&g_entropy);
    mbedtls_ctr_drbg_init(&g_drbg);
    const char* pers = "smcore";
    if (mbedtls_ctr_drbg_seed(&g_drbg, mbedtls_entropy_func, &g_entropy,
                              reinterpret_cast<const unsigned char*>(pers), std::strlen(pers)) != 0) {
        return false;
    }
    g_rngReady = true;
    return true;
}

int RngThunk(void* ctx, unsigned char* out, size_t len) {
    return mbedtls_ctr_drbg_random(ctx, out, len);
}

bool ReadTextFile(const std::string& path, std::string* out) {
    FILE* f = std::fopen(path.c_str(), "rb");
    if (!f) return false;
    char buf[4096];
    size_t n;
    out->clear();
    while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) out->append(buf, n);
    std::fclose(f);
    return !out->empty();
}

std::string WrapPem(const char* label, const Bytes& der) {
    unsigned char* b64 = new unsigned char[der.size() * 2 + 8];
    size_t olen = 0;
    if (mbedtls_base64_encode(b64, der.size() * 2 + 8, &olen, der.data(), der.size()) != 0) {
        delete[] b64;
        return std::string();
    }
    std::string body;
    for (size_t i = 0; i < olen; i += 64) {
        size_t n = (olen - i < 64) ? (olen - i) : 64;
        body.append(reinterpret_cast<char*>(b64 + i), n);
        body.append("\r\n");
    }
    delete[] b64;

    std::string pem;
    pem.append("-----BEGIN ").append(label).append("-----\r\n");
    pem.append(body);
    pem.append("-----END ").append(label).append("-----\r\n");
    return pem;
}

}  // namespace

std::string HexEncode(const unsigned char* p, size_t n) {
    std::string s;
    s.reserve(n * 2);
    for (size_t i = 0; i < n; ++i) {
        char buf[3];
        std::snprintf(buf, sizeof(buf), "%02x", p[i]);
        s.append(buf, 2);
    }
    return s;
}

std::string HexEncode(const Bytes& b) { return HexEncode(b.data(), b.size()); }

bool HexDecode(const std::string& s, Bytes* out) {
    if (s.size() % 2) return false;
    out->clear();
    out->reserve(s.size() / 2);
    for (size_t i = 0; i < s.size(); i += 2) {
        int hi = -1, lo = -1;
        for (int k = 0; k < 2; ++k) {
            char c = s[i + k];
            int v;
            if (c >= '0' && c <= '9') v = c - '0';
            else if (c >= 'a' && c <= 'f') v = c - 'a' + 10;
            else if (c >= 'A' && c <= 'F') v = c - 'A' + 10;
            else return false;
            if (k == 0) hi = v; else lo = v;
        }
        out->push_back(static_cast<unsigned char>((hi << 4) | lo));
    }
    return true;
}

bool Sha256(const Bytes& in, Bytes* out) {
    out->resize(32);
    return mbedtls_sha256(in.data(), in.size(), out->data(), 0) == 0;
}

// ECB is done through the raw AES block API: the generic mbedtls_cipher layer rejects
// MBEDTLS_DECRYPT for ECB-style ciphers in 3.6, and pairing needs the same key both ways.
bool Aes128EcbEncrypt(const unsigned char key[16], const Bytes& in, Bytes* out) {
    if (in.size() % 16) return false;
    mbedtls_aes_context aes;
    mbedtls_aes_init(&aes);
    bool ok = mbedtls_aes_setkey_enc(&aes, key, 128) == 0;
    if (ok) {
        out->resize(in.size());
        for (size_t i = 0; i < in.size() && ok; i += 16) {
            ok = mbedtls_aes_crypt_ecb(&aes, MBEDTLS_AES_ENCRYPT, in.data() + i, out->data() + i) == 0;
        }
    }
    mbedtls_aes_free(&aes);
    return ok;
}

bool Aes128EcbDecrypt(const unsigned char key[16], const Bytes& in, Bytes* out) {
    if (in.size() % 16) return false;
    mbedtls_aes_context aes;
    mbedtls_aes_init(&aes);
    bool ok = mbedtls_aes_setkey_dec(&aes, key, 128) == 0;
    if (ok) {
        out->resize(in.size());
        for (size_t i = 0; i < in.size() && ok; i += 16) {
            ok = mbedtls_aes_crypt_ecb(&aes, MBEDTLS_AES_DECRYPT, in.data() + i, out->data() + i) == 0;
        }
    }
    mbedtls_aes_free(&aes);
    return ok;
}

bool RandomBytes(Bytes* out, size_t n) {
    if (!EnsureRng()) return false;
    out->resize(n);
    return mbedtls_ctr_drbg_random(&g_drbg, out->data(), n) == 0;
}

std::string RandomHex(size_t n) {
    Bytes b;
    if (!RandomBytes(&b, n)) return std::string();
    return HexEncode(b);
}

// ---------------------------------------------------------------- cert helpers

std::string NormalizePem(const std::string& pem) {
    std::string out;
    out.reserve(pem.size() + 2);
    for (char c : pem) {
        if (c == '\r') continue;
        out.push_back(c);
    }
    size_t b = 0;
    while (b < out.size() && (out[b] == '\n' || out[b] == ' ' || out[b] == '\t')) ++b;
    if (b) out.erase(0, b);
    while (!out.empty() && (out.back() == '\n' || out.back() == ' ' || out.back() == '\t')) out.pop_back();
    out.push_back('\n');
    return out;
}

// Standard X.509 fingerprint: SHA-256 over the DER bytes, NOT over the PEM text. Hashing the
// text made two copies of the same certificate look different whenever line endings or the
// canonical PEM happened to differ (the host stores LF, we write CRLF) — which is exactly the
// "cert doesn't match" false alarm this used to print.
bool CertSha256(const std::string& certPem, Bytes* digest) {
    if (certPem.empty()) return false;
    mbedtls_x509_crt crt;
    mbedtls_x509_crt_init(&crt);
    const int rc = mbedtls_x509_crt_parse(
        &crt, reinterpret_cast<const unsigned char*>(certPem.c_str()), certPem.size() + 1);
    bool ok = false;
    if (rc == 0 && crt.raw.len > 0) {
        ok = Sha256(Bytes(crt.raw.p, crt.raw.p + crt.raw.len), digest);
    }
    mbedtls_x509_crt_free(&crt);
    return ok;
}

int CertDerLength(const std::string& certPem) {
    if (certPem.empty()) return 0;
    mbedtls_x509_crt crt;
    mbedtls_x509_crt_init(&crt);
    const int rc = mbedtls_x509_crt_parse(
        &crt, reinterpret_cast<const unsigned char*>(certPem.c_str()), certPem.size() + 1);
    const int len = (rc == 0) ? static_cast<int>(crt.raw.len) : 0;
    mbedtls_x509_crt_free(&crt);
    return len;
}

std::string Fingerprint(const Bytes& digest) {
    std::string s;
    s.reserve(digest.size() * 3);
    for (size_t i = 0; i < digest.size(); ++i) {
        if (i) s.push_back(':');
        char buf[4];
        std::snprintf(buf, sizeof(buf), "%02X", digest[i]);
        s.append(buf, 2);
    }
    return s;
}

std::string CommonNameOf(const std::string& certPem) {
    if (certPem.empty()) return std::string();
    mbedtls_x509_crt crt;
    mbedtls_x509_crt_init(&crt);
    if (mbedtls_x509_crt_parse(&crt, reinterpret_cast<const unsigned char*>(certPem.c_str()),
                               certPem.size() + 1) != 0) {
        mbedtls_x509_crt_free(&crt);
        return std::string();
    }
    char dn[256] = {0};
    int len = mbedtls_x509_dn_gets(dn, sizeof(dn), &crt.subject);
    mbedtls_x509_crt_free(&crt);
    if (len <= 0) return std::string();
    std::string s(dn);
    size_t p = s.find("CN=");
    if (p == std::string::npos) return std::string();
    p += 3;
    size_t e = s.find(',', p);
    return s.substr(p, e == std::string::npos ? std::string::npos : e - p);
}

// ---------------------------------------------------------------- Identity

bool Identity::InitPk(std::string* err) {
    if (pkReady_) return true;
    if (!EnsureRng()) {
        *err = "rng failed";
        return false;
    }
    mbedtls_pk_init(&pk_);
    int rc = mbedtls_pk_parse_key(&pk_, reinterpret_cast<const unsigned char*>(keyPem_.c_str()),
                                  keyPem_.size() + 1, nullptr, 0, RngThunk, &g_drbg);
    if (rc != 0) {
        char msg[64];
        std::snprintf(msg, sizeof(msg), "mbedtls_pk_parse_key -0x%04x", -rc);
        *err = msg;
        return false;
    }
    pkReady_ = true;
    return true;
}

bool Identity::Generate(const std::string& commonName) {
    if (!EnsureRng()) return false;

    mbedtls_pk_context pk;
    mbedtls_pk_init(&pk);
    if (mbedtls_pk_setup(&pk, mbedtls_pk_info_from_type(MBEDTLS_PK_RSA)) != 0) return false;

    // 2048 bits: Sunshine accepts any size and this keeps the very first run fast.
    if (mbedtls_rsa_gen_key(mbedtls_pk_rsa(pk), RngThunk, &g_drbg, 2048, 65537) != 0) return false;

    mbedtls_x509write_cert crt;
    mbedtls_x509write_crt_init(&crt);
    mbedtls_x509write_crt_set_version(&crt, MBEDTLS_X509_CRT_VERSION_3);
    mbedtls_x509write_crt_set_md_alg(&crt, MBEDTLS_MD_SHA256);
    mbedtls_x509write_crt_set_subject_key(&crt, &pk);
    mbedtls_x509write_crt_set_issuer_key(&crt, &pk);

    // Unique CN per install: the host lists devices by name, and a shared fixed CN makes several
    // installs look like the same client in Sunshine's paired-device table.
    const std::string dn = "CN=" + commonName;
    if (mbedtls_x509write_crt_set_subject_name(&crt, dn.c_str()) != 0 ||
        mbedtls_x509write_crt_set_issuer_name(&crt, dn.c_str()) != 0) {
        mbedtls_x509write_crt_free(&crt);
        mbedtls_pk_free(&pk);
        return false;
    }

    Bytes serial;
    if (!RandomBytes(&serial, 8)) {
        mbedtls_x509write_crt_free(&crt);
        mbedtls_pk_free(&pk);
        return false;
    }
    serial[0] &= 0x7f;
    if (mbedtls_x509write_crt_set_serial_raw(&crt, serial.data(), serial.size()) != 0) {
        mbedtls_x509write_crt_free(&crt);
        mbedtls_pk_free(&pk);
        return false;
    }

    char nb[32], na[32];
    std::time_t now = std::time(nullptr);
    std::tm tmv{};
#ifdef _WIN32
    gmtime_s(&tmv, &now);
#else
    gmtime_r(&now, &tmv);
#endif
    std::strftime(nb, sizeof(nb), "%Y%m%d%H%M%S", &tmv);
    std::time_t later = now + 60LL * 60 * 24 * 365 * 20;
#ifdef _WIN32
    gmtime_s(&tmv, &later);
#else
    gmtime_r(&later, &tmv);
#endif
    std::strftime(na, sizeof(na), "%Y%m%d%H%M%S", &tmv);

    if (mbedtls_x509write_crt_set_validity(&crt, nb, na) != 0) {
        mbedtls_x509write_crt_free(&crt);
        mbedtls_pk_free(&pk);
        return false;
    }

    Bytes der(4096);
    int len = mbedtls_x509write_crt_der(&crt, der.data(), der.size(), RngThunk, &g_drbg);
    mbedtls_x509write_crt_free(&crt);
    if (len <= 0) {
        mbedtls_pk_free(&pk);
        return false;
    }
    Bytes certDer(der.end() - len, der.end());  // DER is written to the tail of the buffer
    certPem_ = WrapPem("CERTIFICATE", certDer);

    Bytes keyDer(8192);
    int klen = mbedtls_pk_write_key_der(&pk, keyDer.data(), keyDer.size());
    if (klen <= 0) {
        mbedtls_pk_free(&pk);
        return false;
    }
    Bytes keyOnly(keyDer.end() - klen, keyDer.end());
    keyPem_ = WrapPem("RSA PRIVATE KEY", keyOnly);

    mbedtls_pk_free(&pk);
    return !certPem_.empty() && !keyPem_.empty();
}

bool Identity::LoadOrCreate(const std::string& dir, const std::string& commonName, std::string* err) {
#ifdef _WIN32
    _mkdir(dir.c_str());
#else
    ::mkdir(dir.c_str(), 0700);
#endif
    certPath_ = dir + "\\client.crt";
    keyPath_ = dir + "\\client.key";

    std::string certText, keyText;
    const bool haveCert = ReadTextFile(certPath_, &certText);
    const bool haveKey = ReadTextFile(keyPath_, &keyText);

    if (haveCert && haveKey && certText.find("CERTIFICATE") != std::string::npos &&
        keyText.find("PRIVATE KEY") != std::string::npos) {
        const std::string cn = CommonNameOf(certText);
        if (cn == commonName) {
            certPem_ = certText;
            keyPem_ = keyText;
            std::printf("  identity     : 复用已有证书 %s（CN=%s）\n", certPath_.c_str(), cn.c_str());
            return InitPk(err);
        }
        // A different CN means a different identity, and swapping it would silently unpair us
        // (the host matches clients by this exact certificate). Refuse instead of regenerating.
        *err = "已有证书 CN=" + (cn.empty() ? std::string("(读不出)") : cn) +
               " 与本次期望的 " + commonName +
               " 不一致。换身份请手动删除 client.crt / client.key（删除后需要重新配对）";
        return false;
    }
    std::printf("  identity     : 首次运行，生成客户端证书（RSA 2048，CN=%s）\n", commonName.c_str());

    certPem_.clear();
    keyPem_.clear();
    if (!Generate(commonName)) {
        *err = "certificate generation failed";
        return false;
    }
    // Write first, then keep using exactly the string that went to disk: any later step must
    // present this certificate, never a fresh one.
    FILE* fc = std::fopen(certPath_.c_str(), "wb");
    if (fc) { std::fwrite(certPem_.data(), 1, certPem_.size(), fc); std::fclose(fc); }
    FILE* fk = std::fopen(keyPath_.c_str(), "wb");
    if (fk) { std::fwrite(keyPem_.data(), 1, keyPem_.size(), fk); std::fclose(fk); }

    std::string reread;
    if (ReadTextFile(certPath_, &reread) && NormalizePem(reread) != NormalizePem(certPem_)) {
        *err = "certificate on disk does not match the in-memory one";
        return false;
    }
    std::printf("  identity     : 已写入 %s（后续所有请求都用这一把）\n", certPath_.c_str());
    return InitPk(err);
}

bool Identity::SignSha256(const Bytes& data, Bytes* sig, std::string* err) const {
    Bytes hash;
    if (!Sha256(data, &hash)) {
        *err = "sha256 failed";
        return false;
    }
    sig->resize(512);
    size_t sigLen = 0;
    int rc = mbedtls_pk_sign(const_cast<mbedtls_pk_context*>(&pk_), MBEDTLS_MD_SHA256,
                             hash.data(), hash.size(), sig->data(), sig->size(), &sigLen,
                             RngThunk, &g_drbg);
    if (rc != 0) {
        char msg[64];
        std::snprintf(msg, sizeof(msg), "mbedtls_pk_sign -0x%04x", -rc);
        *err = msg;
        return false;
    }
    sig->resize(sigLen);
    return true;
}

bool Identity::CertSignature(const std::string& certPem, Bytes* sig) {
    mbedtls_x509_crt crt;
    mbedtls_x509_crt_init(&crt);
    int rc = mbedtls_x509_crt_parse(&crt, reinterpret_cast<const unsigned char*>(certPem.c_str()),
                                    certPem.size() + 1);
    if (rc != 0) {
        mbedtls_x509_crt_free(&crt);
        return false;
    }
    sig->assign(crt.sig.p, crt.sig.p + crt.sig.len);
    mbedtls_x509_crt_free(&crt);
    return !sig->empty();
}

bool Identity::VerifySha256(const std::string& certPem, const Bytes& data, const Bytes& sig) {
    mbedtls_x509_crt crt;
    mbedtls_x509_crt_init(&crt);
    if (mbedtls_x509_crt_parse(&crt, reinterpret_cast<const unsigned char*>(certPem.c_str()),
                               certPem.size() + 1) != 0) {
        mbedtls_x509_crt_free(&crt);
        return false;
    }
    Bytes hash;
    bool ok = false;
    if (Sha256(data, &hash)) {
        ok = mbedtls_pk_verify(&crt.pk, MBEDTLS_MD_SHA256, hash.data(), hash.size(),
                               sig.data(), sig.size()) == 0;
    }
    mbedtls_x509_crt_free(&crt);
    return ok;
}

}  // namespace sml
