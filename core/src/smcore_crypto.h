// Minimal crypto/identity helpers for the T05 protocol client.
// Everything goes through mbedTLS (statically linked), so smcore stays self-contained.
#pragma once

// Needed before any mbedTLS header: the certificate's ASN.1 signature bytes live in a member
// that mbedTLS renames ("private_sig") unless this is defined. Layout is identical either way.
#ifndef MBEDTLS_ALLOW_PRIVATE_ACCESS
#define MBEDTLS_ALLOW_PRIVATE_ACCESS 1
#endif

#include <string>
#include <vector>

#include <mbedtls/ctr_drbg.h>
#include <mbedtls/entropy.h>
#include <mbedtls/pk.h>

namespace sml {

using Bytes = std::vector<unsigned char>;

std::string HexEncode(const Bytes& b);
std::string HexEncode(const unsigned char* p, size_t n);
bool HexDecode(const std::string& s, Bytes* out);
bool Sha256(const Bytes& in, Bytes* out);

// AES-128-ECB without padding (NVIDIA pairing uses it; inputs are always 16-byte multiples).
bool Aes128EcbEncrypt(const unsigned char key[16], const Bytes& in, Bytes* out);
bool Aes128EcbDecrypt(const unsigned char key[16], const Bytes& in, Bytes* out);

bool RandomBytes(Bytes* out, size_t n);
std::string RandomHex(size_t n);

// Self-signed client certificate (CN=NVIDIA GameStream Client) + RSA key, persisted as PEM.
// Same identity is reused on every run, so the host keeps seeing one client (requirement #9).
class Identity {
public:
    bool LoadOrCreate(const std::string& dir, std::string* err);
    const std::string& CertPem() const { return certPem_; }
    const std::string& KeyPem() const { return keyPem_; }
    bool SignSha256(const Bytes& data, Bytes* sig, std::string* err) const;

    // ASN.1 signature bytes of a certificate (what NVIDIA's MITM check compares).
    static bool CertSignature(const std::string& certPem, Bytes* sig);
    static bool VerifySha256(const std::string& certPem, const Bytes& data, const Bytes& sig);

private:
    bool Generate();
    bool Load(const std::string& path, std::string* err);
    bool InitPk(std::string* err);

    std::string certPem_;
    std::string keyPem_;
    mbedtls_pk_context pk_{};
    bool pkReady_ = false;
};

}  // namespace sml
