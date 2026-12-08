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

// PEM text with a single "\n" line ending and no trailing blank lines: the form Sunshine stores
// internally, so fingerprints computed from it match regardless of the local file's CRLF.
std::string NormalizePem(const std::string& pem);
// SHA-256 over NormalizePem().
bool CertSha256(const std::string& certPem, Bytes* digest);
// DER length of a PEM certificate (0 when it cannot be parsed). Used to explain length
// differences between our file and the host's stored copy (only line endings, normally).
int CertDerLength(const std::string& certPem);
// "AA:BB:.." uppercase, 32 bytes.
std::string Fingerprint(const Bytes& digest);
// Subject CN of a PEM certificate ("" when it cannot be parsed).
std::string CommonNameOf(const std::string& certPem);

// Self-signed client certificate + RSA key, persisted as PEM. One identity per install, reused on
// every run: the host matches paired clients by certificate, so regenerating it silently unpairs.
class Identity {
public:
    // Loads client.crt/client.key when present and their CN matches `commonName`; otherwise
    // generates a fresh pair once and writes it to the same paths.
    bool LoadOrCreate(const std::string& dir, const std::string& commonName, std::string* err);
    const std::string& CertPem() const { return certPem_; }
    const std::string& KeyPem() const { return keyPem_; }
    const std::string& CertPath() const { return certPath_; }
    const std::string& KeyPath() const { return keyPath_; }
    bool SignSha256(const Bytes& data, Bytes* sig, std::string* err) const;

    // ASN.1 signature bytes of a certificate (what NVIDIA's MITM check compares).
    static bool CertSignature(const std::string& certPem, Bytes* sig);
    static bool VerifySha256(const std::string& certPem, const Bytes& data, const Bytes& sig);

private:
    bool Generate(const std::string& commonName);
    bool InitPk(std::string* err);

    std::string certPem_;
    std::string keyPem_;
    std::string certPath_;
    std::string keyPath_;
    mbedtls_pk_context pk_{};
    bool pkReady_ = false;
};

}  // namespace sml
