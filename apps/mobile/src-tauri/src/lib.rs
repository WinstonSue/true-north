//! True North mobile companion Tauri v2 library entry point and IPC command handlers.

#[cfg(target_os = "android")]
mod android_vault;
pub mod http_bridge;
pub mod pairing;
pub mod store;
pub mod tls;
mod updates;
pub mod ws_bridge;

use http_bridge::{BridgeFetchRequest, BridgeFetchResponse};
use pairing::{ParsedPairingInput, SessionCheckResult};
use serde::Serialize;
use std::sync::Arc;
use store::{HostDirectory, HostStore, PairedHost};
#[cfg(not(target_os = "android"))]
use store::PlatformVault;
use tauri::{AppHandle, Manager, State};
use tls::TlsProbeResult;
use ws_bridge::WsManager;

const MOBILE_USER_AGENT: &str = if cfg!(target_os = "android") {
    "True North Mobile (Android)"
} else {
    "True North Mobile (iOS)"
};

struct AppState {
    store: Arc<HostStore>,
    ws: Arc<WsManager>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: String,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
fn host_list(state: State<'_, AppState>) -> Result<HostDirectory, String> {
    state.store.directory()
}

#[tauri::command]
fn host_select(state: State<'_, AppState>, host_id: Option<String>) -> Result<HostDirectory, String> {
    state.ws.close_all();
    state.store.select(host_id)
}

#[tauri::command]
fn host_rename(state: State<'_, AppState>, host_id: String, name: String) -> Result<HostDirectory, String> {
    state.store.rename(&host_id, &name)
}

#[tauri::command]
async fn host_remove(state: State<'_, AppState>, host_id: String) -> Result<HostDirectory, String> {
    state.ws.close_all();
    pairing::logout_host(&state.store, &host_id, true).await?;
    state.store.directory()
}

#[tauri::command]
fn pair_parse(raw: String) -> Option<ParsedPairingInput> {
    pairing::parse_pairing_input(&raw)
}

#[tauri::command]
async fn pair_probe_tls(origin: String) -> Result<TlsProbeResult, String> {
    tls::probe_server_tls(&origin).await
}

#[tauri::command]
async fn pair_exchange(
    state: State<'_, AppState>,
    origin: String,
    token: String,
    name: String,
    ca_fingerprint_256: Option<String>,
) -> Result<PairedHost, String> {
    state.ws.close_all();
    pairing::exchange_invitation(&state.store, &origin, &token, &name, ca_fingerprint_256).await
}

#[tauri::command]
async fn host_verify_session(
    state: State<'_, AppState>,
    host_id: String,
) -> Result<SessionCheckResult, String> {
    pairing::verify_host_session(&state.store, &host_id).await
}

#[tauri::command]
async fn host_logout(state: State<'_, AppState>, host_id: String) -> Result<HostDirectory, String> {
    state.ws.close_all();
    pairing::logout_host(&state.store, &host_id, true).await?;
    state.store.directory()
}

#[tauri::command]
async fn transport_fetch(
    state: State<'_, AppState>,
    request: BridgeFetchRequest,
) -> Result<BridgeFetchResponse, String> {
    http_bridge::transport_fetch(&state.store, request).await
}

#[tauri::command]
fn transport_ws_open(
    app: AppHandle,
    state: State<'_, AppState>,
    socket_id: String,
    host_id: String,
    url: String,
) -> Result<(), String> {
    state
        .ws
        .open(app, Arc::clone(&state.store), socket_id, host_id, url)
}

#[tauri::command]
fn transport_ws_send(
    state: State<'_, AppState>,
    socket_id: String,
    data: String,
) -> Result<(), String> {
    state.ws.send(&socket_id, data)
}

#[tauri::command]
fn transport_ws_close(
    state: State<'_, AppState>,
    socket_id: String,
    code: Option<u16>,
    reason: Option<String>,
) {
    state.ws.close(&socket_id, code, reason);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tls::crypto_provider();
    let builder = tauri::Builder::default();
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed resolving app data directory: {e}"))?;
            #[cfg(target_os = "android")]
            let vault = Arc::new(android_vault::AndroidVault);
            #[cfg(not(target_os = "android"))]
            let vault = Arc::new(PlatformVault::new(data_dir.clone()));
            let store = Arc::new(HostStore::open(data_dir, vault)?);
            let ws = Arc::new(WsManager::default());
            app.manage(AppState { store, ws });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            updates::check_release,
            updates::request_release,
            host_list,
            host_select,
            host_rename,
            host_remove,
            pair_parse,
            pair_probe_tls,
            pair_exchange,
            host_verify_session,
            host_logout,
            transport_fetch,
            transport_ws_open,
            transport_ws_send,
            transport_ws_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running True North mobile application");
}
