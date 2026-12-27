//! Multi-host directory storage and secure credential vault.
//!
//! Host metadata is stored in `hosts.json`; bearer cookies live exclusively in `SecretVault`
//! (iOS Keychain on Apple platforms) and are never serialized to `hosts.json` or returned to JS.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use zeroize::Zeroizing;

/// Public host metadata safe to expose to the mobile WebView UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PairedHost {
    pub id: String,
    pub name: String,
    pub origin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ca_fingerprint_256: Option<String>,
    pub paired_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_connected_at: Option<u64>,
}

/// Durable directory of all paired desktop hosts and the currently active host selection.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostDirectory {
    pub version: u8,
    pub selected_id: Option<String>,
    pub hosts: Vec<PairedHost>,
}

impl Default for HostDirectory {
    fn default() -> Self {
        Self {
            version: 1,
            selected_id: None,
            hosts: Vec::new(),
        }
    }
}

/// Storage abstraction for opaque host bearer credentials.
pub trait SecretVault: Send + Sync {
    fn get_bearer(&self, host_id: &str) -> Result<Option<Zeroizing<String>>, String>;
    fn set_bearer(&self, host_id: &str, bearer: &str) -> Result<(), String>;
    fn delete_bearer(&self, host_id: &str) -> Result<(), String>;
}

/// In-memory secret vault for deterministic tests.
#[derive(Default)]
pub struct MemoryVault {
    entries: Mutex<HashMap<String, Zeroizing<String>>>,
}

impl SecretVault for MemoryVault {
    fn get_bearer(&self, host_id: &str) -> Result<Option<Zeroizing<String>>, String> {
        let guard = self.entries.lock().map_err(|_| "vault lock poisoned".to_string())?;
        Ok(guard.get(host_id).cloned())
    }

    fn set_bearer(&self, host_id: &str, bearer: &str) -> Result<(), String> {
        let mut guard = self.entries.lock().map_err(|_| "vault lock poisoned".to_string())?;
        guard.insert(host_id.to_string(), Zeroizing::new(bearer.to_string()));
        Ok(())
    }

    fn delete_bearer(&self, host_id: &str) -> Result<(), String> {
        let mut guard = self.entries.lock().map_err(|_| "vault lock poisoned".to_string())?;
        guard.remove(host_id);
        Ok(())
    }
}

/// Native Apple Keychain vault (iOS + macOS), with a private 0600 fallback file only when Keychain is unavailable.
#[cfg(not(target_os = "android"))]
pub struct PlatformVault {
    fallback_dir: PathBuf,
}

#[cfg(not(target_os = "android"))]
impl PlatformVault {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            fallback_dir: app_data_dir.join(".secrets"),
        }
    }

    fn fallback_path(&self, host_id: &str) -> PathBuf {
        self.fallback_dir.join(format!("{host_id}.token"))
    }
}

#[cfg(any(target_os = "ios", target_os = "macos"))]
const KEYCHAIN_SERVICE: &str = "ai.truenorth.mobile.host-cookie";

#[cfg(not(target_os = "android"))]
impl SecretVault for PlatformVault {
    fn get_bearer(&self, host_id: &str) -> Result<Option<Zeroizing<String>>, String> {
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        {
            match security_framework::passwords::get_generic_password(KEYCHAIN_SERVICE, host_id) {
                Ok(bytes) => {
                    let token = String::from_utf8(bytes)
                        .map_err(|_| "Stored bearer credential is not valid UTF-8".to_string())?;
                    return Ok(Some(Zeroizing::new(token)));
                }
                Err(_) => {
                    // Fall through to check private fallback file if Keychain returned errSecItemNotFound or was locked.
                }
            }
        }
        let path = self.fallback_path(host_id);
        match fs::read_to_string(&path) {
            Ok(text) => Ok(Some(Zeroizing::new(text.trim().to_string()))),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(format!("Failed reading host credential: {err}")),
        }
    }

    fn set_bearer(&self, host_id: &str, bearer: &str) -> Result<(), String> {
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        {
            if security_framework::passwords::set_generic_password(
                KEYCHAIN_SERVICE,
                host_id,
                bearer.as_bytes(),
            )
            .is_ok()
            {
                let _ = fs::remove_file(self.fallback_path(host_id));
                return Ok(());
            }
        }
        fs::create_dir_all(&self.fallback_dir)
            .map_err(|e| format!("Failed creating secret directory: {e}"))?;
        let path = self.fallback_path(host_id);
        write_private_file(&path, bearer.as_bytes())
    }

    fn delete_bearer(&self, host_id: &str) -> Result<(), String> {
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        {
            let _ = security_framework::passwords::delete_generic_password(KEYCHAIN_SERVICE, host_id);
        }
        let path = self.fallback_path(host_id);
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(format!("Failed deleting host credential: {err}")),
        }
    }
}

fn write_private_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating directory: {e}"))?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("Failed writing temporary file: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| format!("Failed replacing file atomically: {e}"))?;
    Ok(())
}

/// Thread-safe manager combining `hosts.json` metadata persistence with `SecretVault`.
pub struct HostStore {
    file: PathBuf,
    vault: Arc<dyn SecretVault>,
    state: Mutex<HostDirectory>,
}

impl HostStore {
    pub fn open(app_data_dir: PathBuf, vault: Arc<dyn SecretVault>) -> Result<Self, String> {
        let file = app_data_dir.join("hosts.json");
        let directory = match fs::read_to_string(&file) {
            Ok(raw) => serde_json::from_str::<HostDirectory>(&raw)
                .map_err(|e| format!("Corrupt hosts.json: {e}"))?,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => HostDirectory::default(),
            Err(err) => return Err(format!("Failed reading hosts.json: {err}")),
        };
        Ok(Self {
            file,
            vault,
            state: Mutex::new(directory),
        })
    }

    pub fn directory(&self) -> Result<HostDirectory, String> {
        let guard = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        Ok(guard.clone())
    }

    pub fn host(&self, host_id: &str) -> Result<Option<PairedHost>, String> {
        let guard = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        Ok(guard.hosts.iter().find(|h| h.id == host_id).cloned())
    }

    pub fn bearer(&self, host_id: &str) -> Result<Option<Zeroizing<String>>, String> {
        self.vault.get_bearer(host_id)
    }

    /// Save or update a paired host by origin and persist its bearer into the secure vault.
    pub fn upsert_paired(
        &self,
        origin: String,
        name: String,
        ca_fingerprint_256: Option<String>,
        bearer: &str,
        now_ms: u64,
    ) -> Result<PairedHost, String> {
        let mut current = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        let mut guard = current.clone();
        let trimmed_name = name.trim();
        let display_name = if trimmed_name.is_empty() {
            origin.clone()
        } else {
            trimmed_name.chars().take(128).collect()
        };
        let host = if let Some(existing) = guard.hosts.iter_mut().find(|h| h.origin == origin) {
            existing.ca_fingerprint_256 = ca_fingerprint_256;
            existing.last_connected_at = Some(now_ms);
            if !trimmed_name.is_empty() {
                existing.name = display_name;
            }
            existing.clone()
        } else {
            let entry = PairedHost {
                id: uuid::Uuid::new_v4().to_string(),
                name: display_name,
                origin,
                ca_fingerprint_256,
                paired_at: now_ms,
                last_connected_at: Some(now_ms),
            };
            guard.hosts.push(entry.clone());
            entry
        };
        self.vault.set_bearer(&host.id, bearer)?;
        guard.selected_id = Some(host.id.clone());
        self.persist(&guard)?;
        *current = guard;
        Ok(host)
    }

    pub fn select(&self, host_id: Option<String>) -> Result<HostDirectory, String> {
        let mut guard = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        if let Some(ref id) = host_id {
            if !guard.hosts.iter().any(|h| &h.id == id) {
                return Err("Selected host does not exist".to_string());
            }
        }
        guard.selected_id = host_id;
        self.persist(&guard)?;
        Ok(guard.clone())
    }

    pub fn rename(&self, host_id: &str, name: &str) -> Result<HostDirectory, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() || trimmed.len() > 128 {
            return Err("Host name must be between 1 and 128 characters".to_string());
        }
        let mut guard = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        let target = guard
            .hosts
            .iter_mut()
            .find(|h| h.id == host_id)
            .ok_or_else(|| "Host not found".to_string())?;
        target.name = trimmed.to_string();
        self.persist(&guard)?;
        Ok(guard.clone())
    }

    pub fn touch_connected(&self, host_id: &str, now_ms: u64) -> Result<(), String> {
        let mut guard = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        if let Some(target) = guard.hosts.iter_mut().find(|h| h.id == host_id) {
            target.last_connected_at = Some(now_ms);
            self.persist(&guard)?;
        }
        Ok(())
    }

    pub fn remove(&self, host_id: &str) -> Result<HostDirectory, String> {
        let mut current = self.state.lock().map_err(|_| "store lock poisoned".to_string())?;
        let mut guard = current.clone();
        guard.hosts.retain(|h| h.id != host_id);
        if guard.selected_id.as_deref() == Some(host_id) {
            guard.selected_id = guard.hosts.first().map(|h| h.id.clone());
        }
        self.vault.delete_bearer(host_id)?;
        self.persist(&guard)?;
        *current = guard;
        Ok(current.clone())
    }

    fn persist(&self, directory: &HostDirectory) -> Result<(), String> {
        let json = serde_json::to_string_pretty(directory)
            .map_err(|e| format!("Failed serializing hosts.json: {e}"))?;
        write_private_file(&self.file, format!("{json}\n").as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn failed_vault_write_does_not_publish_a_pairing() {
        let dir = tempdir().unwrap();
        let vault = Arc::new(MemoryVault::default());
        let store = HostStore::open(dir.path().to_path_buf(), vault.clone()).unwrap();
        let _ = std::panic::catch_unwind(|| {
            let _lock = vault.entries.lock().unwrap();
            panic!("simulate unavailable vault");
        });
        assert!(store.upsert_paired("https://host".into(), "Home".into(), None, "token", 1).is_err());
        assert_eq!(store.directory().unwrap(), HostDirectory::default());
        assert!(!dir.path().join("hosts.json").exists());
    }

    #[test]
    fn host_store_keeps_bearers_out_of_hosts_json_and_supports_multi_host_crud() {
        let dir = tempdir().unwrap();
        let vault = Arc::new(MemoryVault::default());
        let store = HostStore::open(dir.path().to_path_buf(), vault.clone()).unwrap();

        let h1 = store
            .upsert_paired(
                "https://192.168.1.10:8743".to_string(),
                "Home Mac".to_string(),
                Some("a".repeat(64)),
                "SECRET_BEARER_ONE",
                1000,
            )
            .unwrap();
        let h2 = store
            .upsert_paired(
                "https://studio.tailnet.ts.net".to_string(),
                "Studio Mac".to_string(),
                None,
                "SECRET_BEARER_TWO",
                2000,
            )
            .unwrap();

        let raw_json = fs::read_to_string(dir.path().join("hosts.json")).unwrap();
        assert!(!raw_json.contains("SECRET_BEARER_ONE"));
        assert!(!raw_json.contains("SECRET_BEARER_TWO"));

        assert_eq!(store.bearer(&h1.id).unwrap().unwrap().as_str(), "SECRET_BEARER_ONE");
        assert_eq!(store.directory().unwrap().selected_id.as_deref(), Some(h2.id.as_str()));

        store.rename(&h1.id, "Living Room Mac").unwrap();
        store.select(Some(h1.id.clone())).unwrap();
        assert_eq!(store.host(&h1.id).unwrap().unwrap().name, "Living Room Mac");

        let after_remove = store.remove(&h1.id).unwrap();
        assert_eq!(after_remove.hosts.len(), 1);
        assert_eq!(after_remove.selected_id.as_deref(), Some(h2.id.as_str()));
        assert!(store.bearer(&h1.id).unwrap().is_none());
    }
}
