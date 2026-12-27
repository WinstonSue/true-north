//! Strict TLS verification for paired True North desktop hosts.
//!
//! - LAN self-signed hosts pin the installation Root CA SHA-256 fingerprint via `PinnedCaVerifier`,
//!   which verifies signature chain, validity window, and IP/DNS SAN via `rustls-webpki`.
//!   Because the root CA (not the leaf) is pinned, automatic 365-day leaf renewal succeeds seamlessly.
//! - Public / Tailscale Serve hosts use OS native root certificates merged with Mozilla webpki roots.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, ServerName, TrustAnchor, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error as TlsError, RootCertStore, SignatureScheme};
use webpki::{anchor_from_trusted_cert, EndEntityCert, KeyUsage, ALL_VERIFICATION_ALGS};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use url::Url;

/// Normalize a colon-separated or raw SHA-256 hex digest into 64 lowercase hex characters.
pub fn normalize_fingerprint(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .filter(|ch| !ch.is_whitespace() && *ch != ':')
        .map(|ch| ch.to_ascii_lowercase())
        .collect();
    if cleaned.len() == 64 && cleaned.chars().all(|ch| ch.is_ascii_hexdigit()) {
        Some(cleaned)
    } else {
        None
    }
}

/// Decode a normalized SHA-256 hex string into its 32-byte digest.
pub fn decode_fingerprint(raw: &str) -> Result<[u8; 32], String> {
    let normalized = normalize_fingerprint(raw).ok_or_else(|| "Invalid SHA-256 fingerprint".to_string())?;
    let bytes = hex::decode(normalized).map_err(|_| "Invalid SHA-256 hex".to_string())?;
    bytes
        .try_into()
        .map_err(|_| "SHA-256 digest must be exactly 32 bytes".to_string())
}

/// Compute the lowercase hex SHA-256 digest of a DER-encoded X.509 certificate.
pub fn sha256_der_hex(der: &[u8]) -> String {
    let digest = Sha256::digest(der);
    hex::encode(digest)
}

/// Format a 64-char hex digest into uppercase colon-separated pairs for user comparison.
pub fn format_fingerprint(hex64: &str) -> String {
    match normalize_fingerprint(hex64) {
        Some(normalized) => normalized
            .to_ascii_uppercase()
            .as_bytes()
            .chunks(2)
            .map(|pair| std::str::from_utf8(pair).unwrap_or_default())
            .collect::<Vec<_>>()
            .join(":"),
        None => hex64.trim().to_string(),
    }
}

/// Custom rustls verifier enforcing signature chain, time validity, SAN, and pinned root CA digest.
#[derive(Debug)]
pub struct PinnedCaVerifier {
    expected_ca_sha256: [u8; 32],
    provider: Arc<CryptoProvider>,
}

impl PinnedCaVerifier {
    pub fn new(expected_ca_sha256: [u8; 32], provider: Arc<CryptoProvider>) -> Self {
        Self {
            expected_ca_sha256,
            provider,
        }
    }
}

impl ServerCertVerifier for PinnedCaVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        let mut anchors: Vec<TrustAnchor<'_>> = Vec::new();
        let mut chain_intermediates: Vec<CertificateDer<'_>> = Vec::new();

        for cert in intermediates {
            let digest: [u8; 32] = Sha256::digest(cert.as_ref()).into();
            if digest == self.expected_ca_sha256 {
                let anchor = anchor_from_trusted_cert(cert)
                    .map_err(|_| TlsError::InvalidCertificate(rustls::CertificateError::BadEncoding))?;
                anchors.push(anchor.to_owned());
            } else {
                chain_intermediates.push(cert.clone());
            }
        }

        // Also allow direct leaf self-signed match when a single self-signed cert is pinned.
        if anchors.is_empty() {
            let leaf_digest: [u8; 32] = Sha256::digest(end_entity.as_ref()).into();
            if leaf_digest == self.expected_ca_sha256 {
                let anchor = anchor_from_trusted_cert(end_entity)
                    .map_err(|_| TlsError::InvalidCertificate(rustls::CertificateError::BadEncoding))?;
                anchors.push(anchor.to_owned());
            }
        }

        if anchors.is_empty() {
            return Err(TlsError::InvalidCertificate(
                rustls::CertificateError::UnknownIssuer,
            ));
        }

        let cert = EndEntityCert::try_from(end_entity)
            .map_err(|_| TlsError::InvalidCertificate(rustls::CertificateError::BadEncoding))?;

        cert.verify_for_usage(
            ALL_VERIFICATION_ALGS,
            &anchors,
            &chain_intermediates,
            now,
            KeyUsage::server_auth(),
            None,
            None,
        )
        .map_err(|err| TlsError::InvalidCertificate(map_webpki_error(err)))?;

        cert.verify_is_valid_for_subject_name(server_name)
            .map_err(|err| TlsError::InvalidCertificate(map_webpki_error(err)))?;

        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

fn map_webpki_error(err: webpki::Error) -> rustls::CertificateError {
    match err {
        webpki::Error::CertExpired { .. } => rustls::CertificateError::Expired,
        webpki::Error::CertNotValidYet { .. } => rustls::CertificateError::NotValidYet,
        webpki::Error::CertNotValidForName => rustls::CertificateError::NotValidForName,
        webpki::Error::UnknownIssuer => rustls::CertificateError::UnknownIssuer,
        _ => rustls::CertificateError::Other(rustls::OtherError(Arc::new(err))),
    }
}

/// Ensure a default ring CryptoProvider exists and return an Arc handle.
#[allow(deprecated)]
pub fn crypto_provider() -> Arc<CryptoProvider> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Construct a rustls `ClientConfig` either pinning a LAN CA fingerprint or trusting platform + Mozilla roots.
pub fn build_rustls_config(ca_fingerprint_256: Option<&str>) -> Result<ClientConfig, String> {
    let provider = crypto_provider();
    if let Some(fp) = ca_fingerprint_256 {
        let digest = decode_fingerprint(fp)?;
        let verifier = Arc::new(PinnedCaVerifier::new(digest, provider.clone()));
        let config = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| format!("TLS protocol configuration failed: {e}"))?
            .dangerous()
            .with_custom_certificate_verifier(verifier)
            .with_no_client_auth();
        return Ok(config);
    }

    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let native = rustls_native_certs::load_native_certs();
    for cert in native.certs {
        let _ = roots.add(cert);
    }
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("TLS protocol configuration failed: {e}"))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(config)
}

/// Result of probing a host's TLS certificate chain prior to user TOFU confirmation.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TlsProbeResult {
    pub origin: String,
    pub system_trusted: bool,
    pub ca_fingerprint_256: Option<String>,
    pub ca_fingerprint_formatted: Option<String>,
    pub chain_length: usize,
}

#[derive(Debug)]
struct CaptureChainVerifier {
    captured: Arc<Mutex<Vec<Vec<u8>>>>,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for CaptureChainVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        if let Ok(mut guard) = self.captured.lock() {
            guard.clear();
            guard.push(end_entity.as_ref().to_vec());
            for cert in intermediates {
                guard.push(cert.as_ref().to_vec());
            }
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Perform a credential-free TLS handshake against `origin` to check whether the OS trusts it
/// or whether the user should verify and pin its presented root CA fingerprint.
pub async fn probe_server_tls(origin: &str) -> Result<TlsProbeResult, String> {
    let parsed = Url::parse(origin).map_err(|_| "Invalid origin URL".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Only HTTPS origins are supported".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "Missing host in origin".to_string())?
        .to_string();
    let port = parsed.port_or_known_default().unwrap_or(443);
    let server_name = ServerName::try_from(host.clone())
        .map_err(|_| "Invalid server host name".to_string())?;

    // First attempt strict platform/Mozilla root verification.
    if let Ok(system_config) = build_rustls_config(None) {
        if let Ok(stream) = TcpStream::connect((host.as_str(), port)).await {
            let connector = TlsConnector::from(Arc::new(system_config));
            if connector.connect(server_name.clone(), stream).await.is_ok() {
                return Ok(TlsProbeResult {
                    origin: parsed.origin().ascii_serialization(),
                    system_trusted: true,
                    ca_fingerprint_256: None,
                    ca_fingerprint_formatted: None,
                    chain_length: 0,
                });
            }
        }
    }

    // Otherwise capture the presented chain without sending any HTTP request or credentials.
    let captured = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
    let provider = crypto_provider();
    let probe_config = ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("Probe TLS config failed: {e}"))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(CaptureChainVerifier {
            captured: captured.clone(),
            provider,
        }))
        .with_no_client_auth();

    let stream = TcpStream::connect((host.as_str(), port))
        .await
        .map_err(|e| format!("Could not reach host {host}:{port}: {e}"))?;
    let connector = TlsConnector::from(Arc::new(probe_config));
    connector
        .connect(server_name, stream)
        .await
        .map_err(|e| format!("TLS handshake failed: {e}"))?;

    let chain = captured
        .lock()
        .map_err(|_| "Certificate capture lock poisoned".to_string())?;
    let root_der = chain.last();
    let fp = root_der.map(|der| sha256_der_hex(der));
    let formatted = fp.as_deref().map(format_fingerprint);
    Ok(TlsProbeResult {
        origin: parsed.origin().ascii_serialization(),
        system_trusted: false,
        ca_fingerprint_256: fp,
        ca_fingerprint_formatted: formatted,
        chain_length: chain.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rcgen::{BasicConstraints, CertificateParams, DistinguishedName, DnType, IsCa, KeyPair, SanType};
    use std::net::{IpAddr, Ipv4Addr};
    use std::time::{Duration, SystemTime};

    fn make_ca_and_leaf(
        ip: Ipv4Addr,
        valid_days: i64,
    ) -> (rcgen::Certificate, KeyPair, CertificateDer<'static>, CertificateDer<'static>) {
        let mut ca_params = CertificateParams::default();
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
        let mut ca_dn = DistinguishedName::new();
        ca_dn.push(DnType::CommonName, "True North Test CA");
        ca_params.distinguished_name = ca_dn;
        let ca_key = KeyPair::generate().expect("ca key");
        let ca_cert = ca_params.self_signed(&ca_key).expect("ca cert");

        let leaf_der = issue_leaf(&ca_cert, &ca_key, ip, valid_days);
        let ca_der = CertificateDer::from(ca_cert.der().to_vec());
        (ca_cert, ca_key, ca_der, leaf_der)
    }

    fn issue_leaf(
        ca_cert: &rcgen::Certificate,
        ca_key: &KeyPair,
        ip: Ipv4Addr,
        valid_days: i64,
    ) -> CertificateDer<'static> {
        let mut leaf_params = CertificateParams::default();
        leaf_params.subject_alt_names = vec![SanType::IpAddress(IpAddr::V4(ip))];
        if valid_days < 0 {
            leaf_params.not_before = rcgen::date_time_ymd(2020, 1, 1);
            leaf_params.not_after = rcgen::date_time_ymd(2020, 1, 2);
        }
        let leaf_key = KeyPair::generate().expect("leaf key");
        let leaf_cert = leaf_params.signed_by(&leaf_key, ca_cert, ca_key).expect("leaf cert");
        CertificateDer::from(leaf_cert.der().to_vec())
    }

    #[test]
    fn pinned_ca_verifies_leaf_and_survives_leaf_renewal() {
        let ip = Ipv4Addr::new(192, 168, 10, 42);
        let (ca_cert, ca_key, ca_der, leaf_der) = make_ca_and_leaf(ip, 365);
        let fp = sha256_der_hex(ca_der.as_ref());
        let verifier = PinnedCaVerifier::new(decode_fingerprint(&fp).unwrap(), crypto_provider());
        let server_name = ServerName::IpAddress(ip.into());
        let now = UnixTime::since_unix_epoch(
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or(Duration::from_secs(0)),
        );

        assert!(verifier
            .verify_server_cert(&leaf_der, &[ca_der.clone()], &server_name, &[], now)
            .is_ok());

        // Renew leaf under the exact same CA -> must remain trusted without re-pairing!
        let renewed_leaf = issue_leaf(&ca_cert, &ca_key, ip, 365);
        assert!(verifier
            .verify_server_cert(&renewed_leaf, &[ca_der], &server_name, &[], now)
            .is_ok());
    }

    #[test]
    fn pinned_ca_rejects_wrong_fingerprint_wrong_san_and_expired_cert() {
        let ip = Ipv4Addr::new(192, 168, 10, 42);
        let (_ca_cert, _ca_key, ca_der, leaf_der) = make_ca_and_leaf(ip, 365);
        let fp = sha256_der_hex(ca_der.as_ref());
        let now = UnixTime::since_unix_epoch(
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or(Duration::from_secs(0)),
        );

        // Wrong fingerprint
        let wrong_verifier = PinnedCaVerifier::new([0xAA; 32], crypto_provider());
        assert!(wrong_verifier
            .verify_server_cert(&leaf_der, &[ca_der.clone()], &ServerName::IpAddress(ip.into()), &[], now)
            .is_err());

        // Wrong SAN IP
        let right_verifier = PinnedCaVerifier::new(decode_fingerprint(&fp).unwrap(), crypto_provider());
        let wrong_ip = ServerName::IpAddress(Ipv4Addr::new(192, 168, 10, 99).into());
        assert!(right_verifier
            .verify_server_cert(&leaf_der, &[ca_der], &wrong_ip, &[], now)
            .is_err());

        // Expired leaf
        let (_ca2, _key2, ca2_der, expired_leaf) = make_ca_and_leaf(ip, -1);
        let fp2 = sha256_der_hex(ca2_der.as_ref());
        let verifier2 = PinnedCaVerifier::new(decode_fingerprint(&fp2).unwrap(), crypto_provider());
        assert!(verifier2
            .verify_server_cert(&expired_leaf, &[ca2_der], &ServerName::IpAddress(ip.into()), &[], now)
            .is_err());
    }

    #[test]
    fn fingerprint_normalization_and_formatting_roundtrip() {
        let raw = "aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99";
        let normalized = normalize_fingerprint(raw).unwrap();
        assert_eq!(normalized.len(), 64);
        assert_eq!(format_fingerprint(&normalized), raw.to_ascii_uppercase());
        assert!(normalize_fingerprint("not-valid").is_none());
    }
}
