//! Native release checks never receive a download URL from the WebView.
use serde::Deserialize;
use std::{collections::HashMap, time::Duration};
use tauri::AppHandle;

const RELEASES: &str = "https://github.com/WinstonSue/true-north/releases";

#[derive(Deserialize)]
struct Release {
    version: String,
    assets: HashMap<String, String>,
    ios: bool,
}

fn stable(version: &str) -> Option<[u32; 3]> {
    let parts: Vec<u32> = version
        .split('.')
        .map(|s| s.parse())
        .collect::<Result<_, _>>()
        .ok()?;
    let [a, b, c] = parts.try_into().ok()?;
    (format!("{a}.{b}.{c}") == version).then_some([a, b, c])
}

impl Release {
    fn available(&self, current: &str, platform: &str) -> bool {
        let (Some(next), Some(installed)) = (stable(&self.version), stable(current)) else {
            return false;
        };
        next > installed
            && match platform {
                "ios" => self.ios,
                "android" => self.assets.get("TrueNorth.apk").is_some_and(|sha| {
                    sha.len() == 64 && sha.bytes().all(|c| c.is_ascii_hexdigit())
                }),
                _ => false,
            }
    }
}

async fn fetch(
    url: String,
    limit: usize,
    seconds: u64,
    mut consume: impl FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    let mut response = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(seconds))
        .user_agent("TrueNorth-Update")
        .build()
        .map_err(|_| "client")?
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "network")?;
    let mut size = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        size += chunk.len();
        if size > limit {
            return Err("size".into());
        }
        consume(&chunk)?;
    }
    Ok(())
}

async fn latest(app: &AppHandle) -> Result<Option<Release>, String> {
    let mut bytes = Vec::new();
    fetch(
        format!("{RELEASES}/latest/download/latest.json"),
        65536,
        20,
        |chunk| {
            bytes.extend_from_slice(chunk);
            Ok(())
        },
    )
    .await?;
    let release: Release = serde_json::from_slice(&bytes).map_err(|_| "manifest")?;
    Ok(release
        .available(
            &app.package_info().version.to_string(),
            std::env::consts::OS,
        )
        .then_some(release))
}

#[tauri::command]
pub async fn check_release(app: AppHandle) -> Result<Option<String>, String> {
    Ok(latest(&app).await?.map(|r| r.version))
}

#[tauri::command]
pub async fn request_release(app: AppHandle, version: String) -> Result<(), String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = LOCK.try_lock().map_err(|_| "busy")?;
    let release = latest(&app)
        .await?
        .filter(|r| r.version == version)
        .ok_or("changed")?;
    install(app, release).await
}

#[cfg(target_os = "ios")]
async fn install(app: AppHandle, release: Release) -> Result<(), String> {
    use tauri::Manager;
    let dir = app.path().document_dir().map_err(|_| "documents")?;
    let pending = dir.join("update.tmp");
    std::fs::write(&pending, release.version)
        .and_then(|_| std::fs::rename(pending, dir.join("update.txt")))
        .map_err(|_| "write".into())
}

#[cfg(target_os = "android")]
async fn install(app: AppHandle, release: Release) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use tauri::Manager;
    let dir = app.path().app_cache_dir().map_err(|_| "cache")?;
    use std::io::Write;
    std::fs::create_dir_all(&dir).map_err(|_| "write")?;
    let file = dir.join("update.apk");
    let pending = dir.join("update.part");
    let mut out = std::fs::File::create(&pending).map_err(|_| "write")?;
    let mut hash = Sha256::new();
    let result = fetch(
        format!("{RELEASES}/download/v{}/TrueNorth.apk", release.version),
        256 * 1024 * 1024,
        300,
        |chunk| {
            hash.update(chunk);
            out.write_all(chunk).map_err(|_| "write".into())
        },
    )
    .await;
    drop(out);
    if result.is_err() || hex::encode(hash.finalize()) != release.assets["TrueNorth.apk"] {
        let _ = std::fs::remove_file(pending);
        return result.and(Err("checksum".into()));
    }
    std::fs::rename(pending, &file).map_err(|_| "write")?;
    crate::android_vault::install_apk(file.to_str().ok_or("path")?, &release.version)
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
async fn install(_: AppHandle, _: Release) -> Result<(), String> {
    Err("unsupported".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_newer_stable_platform_asset() {
        let mut r = Release {
            version: "1.10.0".into(),
            ios: true,
            assets: HashMap::new(),
        };
        assert!(r.available("1.9.9", "ios"));
        assert!(!r.available("1.10.0", "ios"));
        assert!(!r.available("2.0.0", "ios"));
        assert!(!r.available("1.9.9", "android"));
        r.assets.insert("TrueNorth.apk".into(), "a".repeat(64));
        assert!(r.available("1.9.9", "android"));
        r.version = "1.11.0-rc".into();
        assert!(!r.available("1.9.9", "android"));
    }
}
