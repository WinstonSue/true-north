//! Native HTTPS fetch proxy for DSH ClientTransportHooks and FileUploadHooks.
//!
//! Injects the origin-bound bearer cookie inside Rust so WebView JavaScript never accesses raw secrets.

use crate::pairing::{build_http_client, cookie_name_for_origin};
use crate::store::HostStore;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, COOKIE, ORIGIN, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use url::Url;

use crate::MOBILE_USER_AGENT;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeFetchRequest {
    pub host_id: String,
    pub path: String,
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body_base64: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeFetchResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body_base64: String,
}

/// Resolve a document-relative or absolute path strictly beneath `host_origin`.
pub fn resolve_host_url(host_origin: &str, path: &str) -> Result<Url, String> {
    let base = Url::parse(host_origin).map_err(|_| "Invalid host origin".to_string())?;
    let trimmed = path.trim();
    let target = if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Url::parse(trimmed).map_err(|_| "Invalid absolute request URL".to_string())?
    } else {
        let normalized = if trimmed.starts_with('/') {
            trimmed.to_string()
        } else {
            format!("/{trimmed}")
        };
        base.join(&normalized)
            .map_err(|_| "Invalid relative request path".to_string())?
    };
    if target.origin() != base.origin() {
        return Err("Refused cross-origin request outside paired host".to_string());
    }
    Ok(target)
}

/// Execute one authenticated HTTPS request on behalf of the active mobile host.
pub async fn transport_fetch(
    store: &HostStore,
    req: BridgeFetchRequest,
) -> Result<BridgeFetchResponse, String> {
    let host = store
        .host(&req.host_id)?
        .ok_or_else(|| "Paired host not found".to_string())?;
    let bearer = store
        .bearer(&req.host_id)?
        .ok_or_else(|| "Host session is not authenticated".to_string())?;

    let target = resolve_host_url(&host.origin, &req.path)?;
    let method = reqwest::Method::from_bytes(req.method.to_ascii_uppercase().as_bytes())
        .map_err(|_| "Unsupported HTTP method".to_string())?;
    if !matches!(method, reqwest::Method::GET | reqwest::Method::POST | reqwest::Method::HEAD) {
        return Err(format!("Method {} is not permitted by device listener", method));
    }

    let mut headers = HeaderMap::new();
    for (k, v) in &req.headers {
        let lower = k.to_ascii_lowercase();
        // Never allow JS to spoof security-sensitive framing or credential headers.
        if matches!(lower.as_str(), "cookie" | "host" | "origin" | "sec-fetch-site") {
            continue;
        }
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(lower.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            headers.insert(name, val);
        }
    }
    let cookie_val = format!("{}={}", cookie_name_for_origin(&host.origin), bearer.as_str());
    headers.insert(
        COOKIE,
        HeaderValue::from_str(&cookie_val).map_err(|_| "Invalid cookie header".to_string())?,
    );
    headers.insert(
        ORIGIN,
        HeaderValue::from_str(&host.origin).map_err(|_| "Invalid origin header".to_string())?,
    );
    headers.insert(USER_AGENT, HeaderValue::from_static(MOBILE_USER_AGENT));

    let client = build_http_client(host.ca_fingerprint_256.as_deref())?;
    let mut builder = client.request(method, target).headers(headers);
    if let Some(body_b64) = req.body_base64 {
        let bytes = BASE64
            .decode(body_b64)
            .map_err(|_| "Request body is not valid base64".to_string())?;
        builder = builder.body(bytes);
    }

    let response = builder
        .send()
        .await
        .map_err(|e| format!("Host transport request failed: {e}"))?;
    let status = response.status().as_u16();
    let resp_headers: Vec<(String, String)> = response
        .headers()
        .iter()
        .filter(|(k, _)| !k.as_str().eq_ignore_ascii_case("set-cookie"))
        .filter_map(|(k, v)| v.to_str().ok().map(|s| (k.as_str().to_string(), s.to_string())))
        .collect();
    let body = response
        .bytes()
        .await
        .map_err(|e| format!("Failed reading host response body: {e}"))?;

    Ok(BridgeFetchResponse {
        status,
        headers: resp_headers,
        body_base64: BASE64.encode(&body),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_same_origin_paths_and_rejects_cross_origin() {
        let origin = "https://192.168.1.5:8743";
        assert_eq!(
            resolve_host_url(origin, "api/session/list").unwrap().as_str(),
            "https://192.168.1.5:8743/api/session/list"
        );
        assert_eq!(
            resolve_host_url(origin, "/api/upload?sessionId=abc").unwrap().as_str(),
            "https://192.168.1.5:8743/api/upload?sessionId=abc"
        );
        assert!(resolve_host_url(origin, "https://evil.example/api").is_err());
    }
}
