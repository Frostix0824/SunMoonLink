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

bool Identity::Generate() {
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

    const char* name = "CN=NVIDIA GameStream Client";
    if (mbedtls_x509write_crt_set_subject_name(&crt, name) != 0 ||
        mbedtls_x509write_crt_set_issuer_name(&crt, name) != 0) {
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

bool Identity::LoadOrCreate(const std::string& dir, std::string* err) {
#ifdef _WIN32
    _mkdir(dir.c_str());
#else
    ::mkdir(dir.c_str(), 0700);
#endif
    const std::string certPath = dir + "\\client.crt";
    const std::string keyPath = dir + "\\client.key";

    std::string certText, keyText;
    const bool haveCert = ReadTextFile(certPath, &certText);
    const bool haveKey = ReadTextFile(keyPath, &keyText);

    if (haveCert && haveKey && certText.find("CERTIFICATE") != std::string::npos &&
        keyText.find("PRIVATE KEY") != std::string::npos) {
        certPem_ = certText;
        keyPem_ = keyText;
        std::printf("  identity     : loaded %s\n", certPath.c_str());
        return InitPk(err);
    }

    std::printf("  identity     : generating new self-signed client certificate (RSA 2048)...\n");
    certPem_.clear();
    keyPem_.clear();
    if (!Generate()) {
        *err = "certificate generation failed";
        return false;
    }
    FILE* fc = std::fopen(certPath.c_str(), "wb");
    if (fc) { std::fwrite(certPem_.data(), 1, certPem_.size(), fc); std::fclose(fc); }
    FILE* fk = std::fopen(keyPath.c_str(), "wb");
    if (fk) { std::fwrite(keyPem_.data(), 1, keyPem_.size(), fk); std::fclose(fk); }
    std::printf("  identity     : wrote %s\n", certPath.c_str());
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
