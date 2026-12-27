//! Mobile pairing URI parser, origin-bound cookie derivation, and host session handshake.

use crate::store::{HostStore, PairedHost};
use crate::tls::{build_rustls_config, normalize_fingerprint};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use reqwest::header::{COOKIE, ORIGIN, USER_AGENT};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use url::Url;

use crate::MOBILE_USER_AGENT;

/// Parsed mobile QR URI or desktop browser invitation link.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedPairingInput {
    pub origin: String,
    pub token: String,
    pub ca_fingerprint_256: Option<String>,
    pub suggested_name: String,
    pub format: String,
}

/// Session verification state returned by `GET /auth/session`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionCheckResult {
    pub authenticated: bool,
    pub status: u16,
    pub revision: Option<String>,
}

fn is_valid_token(token: &str) -> bool {
    token.len() == 43
        && token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn canonical_https_origin(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw).ok()?;
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    let origin = parsed.origin().ascii_serialization();
    if origin == raw {
        Some(origin)
    } else {
        None
    }
}

/// Parse either `truenorth-pair://v1?origin=...&token=...[&fp=...]` or `https://.../pair#<token>`.
pub fn parse_pairing_input(raw: &str) -> Option<ParsedPairingInput> {
    let text = raw.trim();
    let url = Url::parse(text).ok()?;
    if url.scheme() == "truenorth-pair" {
        if url.host_str() != Some("v1") || (!url.path().is_empty() && url.path() != "/") {
            return None;
        }
        let mut origin_param: Option<String> = None;
        let mut token_param: Option<String> = None;
        let mut fp_param: Option<String> = None;
        for (k, v) in url.query_pairs() {
            match k.as_ref() {
                "origin" => origin_param = Some(v.into_owned()),
                "token" => token_param = Some(v.into_owned()),
                "fp" => fp_param = Some(v.into_owned()),
                _ => {}
            }
        }
        let origin = canonical_https_origin(origin_param.as_deref()?)?;
        let token = token_param?;
        if !is_valid_token(&token) {
            return None;
        }
        let ca_fingerprint_256 = match fp_param {
            Some(ref fp) if !fp.is_empty() => Some(normalize_fingerprint(fp)?),
            _ => None,
        };
        let parsed_origin = Url::parse(&origin).ok()?;
        let suggested_name = match parsed_origin.port() {
            Some(port) => format!("{}:{port}", parsed_origin.host_str().unwrap_or_default()),
            None => parsed_origin.host_str().unwrap_or_default().to_string(),
        };
        return Some(ParsedPairingInput {
            origin,
            token,
            ca_fingerprint_256,
            suggested_name,
            format: "mobile-uri".to_string(),
        });
    }

    if url.scheme() == "https" {
        let origin = url.origin().ascii_serialization();
        canonical_https_origin(&origin)?;
        let token = url.fragment()?.to_string();
        if text != format!("{origin}/pair#{token}") || !is_valid_token(&token) {
            return None;
        }
        let suggested_name = match url.port() {
            Some(port) => format!("{}:{port}", url.host_str().unwrap_or_default()),
            None => url.host_str().unwrap_or_default().to_string(),
        };
        return Some(ParsedPairingInput {
            origin,
            token,
            ca_fingerprint_256: None,
            suggested_name,
            format: "https-link".to_string(),
        });
    }

    None
}

/// Derive the exact `__Host-tn-<base64url(sha256(origin))>` cookie name matching `DeviceHttp`.
pub fn cookie_name_for_origin(origin: &str) -> String {
    let digest = Sha256::digest(origin.as_bytes());
    format!("__Host-tn-{}", URL_SAFE_NO_PAD.encode(digest))
}

/// Extract the bearer value for `cookie_name` from HTTP `Set-Cookie` response headers.
pub fn extract_bearer_cookie<'a, I>(headers: I, cookie_name: &str) -> Option<String>
where
    I: IntoIterator<Item = &'a str>,
{
    let prefix = format!("{cookie_name}=");
    for header in headers {
        if let Some(first) = header.split(';').next() {
            let trimmed = first.trim();
            if let Some(value) = trimmed.strip_prefix(&prefix) {
                if is_valid_token(value) {
                    return Some(value.to_string());
                }
            }
        }
    }
    None
}

/// Build a reqwest client pinned to `ca_fingerprint_256` (or OS roots when None) with redirects disabled.
pub fn build_http_client(ca_fingerprint_256: Option<&str>) -> Result<reqwest::Client, String> {
    let tls = build_rustls_config(ca_fingerprint_256)?;
    reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .no_proxy()
        .build()
        .map_err(|e| format!("Failed creating HTTPS client: {e}"))
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Exchange a one-use invitation token at `POST /auth/exchange` and persist the host + secure cookie.
pub async fn exchange_invitation(
    store: &HostStore,
    origin: &str,
    token: &str,
    name: &str,
    ca_fingerprint_256: Option<String>,
) -> Result<PairedHost, String> {
    let canonical = canonical_https_origin(origin).ok_or_else(|| "Invalid HTTPS origin".to_string())?;
    if !is_valid_token(token) {
        return Err("Invalid invitation token".to_string());
    }
    let normalized_fp = match ca_fingerprint_256 {
        Some(ref fp) if !fp.is_empty() => Some(
            normalize_fingerprint(fp).ok_or_else(|| "Invalid CA SHA-256 fingerprint".to_string())?,
        ),
        _ => None,
    };

    let client = build_http_client(normalized_fp.as_deref())?;
    let response = client
        .post(format!("{canonical}/auth/exchange"))
        .header(ORIGIN, &canonical)
        .header("content-type", "text/plain")
        .header(USER_AGENT, MOBILE_USER_AGENT)
        .body(token.to_string())
        .send()
        .await
        .map_err(|e| format!("Could not connect to host: {e}"))?;

    if response.status().as_u16() != 204 {
        return Err(format!("Pairing refused by host (HTTP {})", response.status().as_u16()));
    }

    let cookie_name = cookie_name_for_origin(&canonical);
    let set_cookies: Vec<&str> = response
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .collect();
    let bearer = extract_bearer_cookie(set_cookies, &cookie_name)
        .ok_or_else(|| "Host did not return a valid device session cookie".to_string())?;

    store.upsert_paired(canonical, name.to_string(), normalized_fp, &bearer, now_epoch_ms())
}

/// Verify whether the stored bearer cookie for `host_id` is still admitted by the host.
pub async fn verify_host_session(store: &HostStore, host_id: &str) -> Result<SessionCheckResult, String> {
    let host = store
        .host(host_id)?
        .ok_or_else(|| "Host not found".to_string())?;
    let Some(bearer) = store.bearer(host_id)? else {
        return Ok(SessionCheckResult {
            authenticated: false,
            status: 401,
            revision: None,
        });
    };
    let cookie_header = format!("{}={}", cookie_name_for_origin(&host.origin), bearer.as_str());
    let client = build_http_client(host.ca_fingerprint_256.as_deref())?;
    let response = client
        .get(format!("{}/auth/session", host.origin))
        .header(COOKIE, cookie_header)
        .header(USER_AGENT, MOBILE_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Host session verification failed: {e}"))?;

    let status = response.status().as_u16();
    let revision = response
        .headers()
        .get("x-tn-revision")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    if status == 204 {
        let _ = store.touch_connected(host_id, now_epoch_ms());
    }
    Ok(SessionCheckResult {
        authenticated: status == 204,
        status,
        revision,
    })
}

/// Revoke the companion session on the host (`POST /auth/logout`) and purge local credentials.
pub async fn logout_host(store: &HostStore, host_id: &str, remove_host: bool) -> Result<(), String> {
    if let (Ok(Some(host)), Ok(Some(bearer))) = (store.host(host_id), store.bearer(host_id)) {
        if let Ok(client) = build_http_client(host.ca_fingerprint_256.as_deref()) {
            let cookie_header = format!("{}={}", cookie_name_for_origin(&host.origin), bearer.as_str());
            let _ = client
                .post(format!("{}/auth/logout", host.origin))
                .header(ORIGIN, &host.origin)
                .header(COOKIE, cookie_header)
                .header(USER_AGENT, MOBILE_USER_AGENT)
                .send()
                .await;
        }
    }
    if remove_host {
        let _ = store.remove(host_id)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_mobile_uri_and_https_link_identically_to_ts() {
        let token = "A".repeat(43);
        let fp = "b2".repeat(32);
        let uri = format!(
            "truenorth-pair://v1?origin=https%3A%2F%2F192.168.1.5%3A8743&token={token}&fp={}",
            fp.to_ascii_uppercase()
        );
        let parsed = parse_pairing_input(&uri).unwrap();
        assert_eq!(parsed.origin, "https://192.168.1.5:8743");
        assert_eq!(parsed.token, token);
        assert_eq!(parsed.ca_fingerprint_256.as_deref(), Some(fp.as_str()));
        assert_eq!(parsed.suggested_name, "192.168.1.5:8743");

        let link = format!("https://mac.tailnet.ts.net/pair#{token}");
        let parsed_link = parse_pairing_input(&link).unwrap();
        assert_eq!(parsed_link.origin, "https://mac.tailnet.ts.net");
        assert_eq!(parsed_link.ca_fingerprint_256, None);
        assert_eq!(parsed_link.suggested_name, "mac.tailnet.ts.net");

        assert!(parse_pairing_input("http://192.168.1.5:8743/pair#short").is_none());
    }

    #[test]
    fn cookie_name_and_set_cookie_extraction_match_device_http() {
        let origin = "https://192.168.1.5:8743";
        let name = cookie_name_for_origin(origin);
        assert!(name.starts_with("__Host-tn-"));
        let bearer = "Z".repeat(43);
        let header = format!("{name}={bearer}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000");
        assert_eq!(
            extract_bearer_cookie([header.as_str()], &name).as_deref(),
            Some(bearer.as_str())
        );
        assert!(extract_bearer_cookie(["other=abc"], &name).is_none());
    }
}
