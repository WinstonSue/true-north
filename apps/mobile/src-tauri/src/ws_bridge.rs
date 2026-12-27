//! Authenticated WebSocket bridge over rustls for `/api/remote.mux`.

use crate::http_bridge::resolve_host_url;
use crate::pairing::cookie_name_for_origin;
use crate::store::HostStore;
use crate::tls::build_rustls_config;
use futures_util::{SinkExt, StreamExt};
use http::header::{COOKIE, HOST, ORIGIN, USER_AGENT};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async_tls_with_config, Connector};

use crate::MOBILE_USER_AGENT;
pub const WS_EVENT_CHANNEL: &str = "tn-ws-event";

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WsBridgeEvent {
    Open { id: String },
    Message { id: String, data: String },
    Error { id: String, message: String },
    Close { id: String, code: u16, reason: String },
}

enum WsCommand {
    Send(String),
    Close(u16, String),
}

/// Active WebSocket handles keyed by opaque frontend socket id.
#[derive(Default)]
pub struct WsManager {
    sockets: Mutex<HashMap<String, mpsc::UnboundedSender<WsCommand>>>,
}

impl WsManager {
    pub fn open(
        self: &Arc<Self>,
        app: AppHandle,
        store: Arc<HostStore>,
        socket_id: String,
        host_id: String,
        url_or_path: String,
    ) -> Result<(), String> {
        let host = store
            .host(&host_id)?
            .ok_or_else(|| "Paired host not found".to_string())?;
        let bearer = store
            .bearer(&host_id)?
            .ok_or_else(|| "Host session is not authenticated".to_string())?;

        // Convert wss:// back to https:// for strict origin check, then switch to wss://.
        let normalized_input = if let Some(rest) = url_or_path.strip_prefix("wss://") {
            format!("https://{rest}")
        } else {
            url_or_path
        };
        let mut target = resolve_host_url(&host.origin, &normalized_input)?;
        target
            .set_scheme("wss")
            .map_err(|_| "Failed building wss URL".to_string())?;

        let tls_config = build_rustls_config(host.ca_fingerprint_256.as_deref())?;
        let connector = Connector::Rustls(Arc::new(tls_config));
        let cookie_val = format!("{}={}", cookie_name_for_origin(&host.origin), bearer.as_str());
        let host_header = match target.port() {
            Some(port) => format!("{}:{port}", target.host_str().unwrap_or_default()),
            None => target.host_str().unwrap_or_default().to_string(),
        };

        let mut request = target
            .as_str()
            .into_client_request()
            .map_err(|e| format!("Failed creating WS request: {e}"))?;
        let headers = request.headers_mut();
        headers.insert(
            HOST,
            host_header
                .parse()
                .map_err(|_| "Invalid WS Host header".to_string())?,
        );
        headers.insert(
            ORIGIN,
            host.origin
                .parse()
                .map_err(|_| "Invalid WS Origin header".to_string())?,
        );
        headers.insert(
            COOKIE,
            cookie_val
                .parse()
                .map_err(|_| "Invalid WS Cookie header".to_string())?,
        );
        headers.insert(USER_AGENT, MOBILE_USER_AGENT.parse().unwrap());

        let (tx, mut rx) = mpsc::unbounded_channel::<WsCommand>();
        {
            let mut guard = self.sockets.lock().map_err(|_| "ws lock poisoned".to_string())?;
            guard.insert(socket_id.clone(), tx);
        }

        let manager = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let connected = connect_async_tls_with_config(request, None, false, Some(connector)).await;
            let (ws_stream, _) = match connected {
                Ok(pair) => pair,
                Err(err) => {
                    let _ = app.emit(
                        WS_EVENT_CHANNEL,
                        WsBridgeEvent::Error {
                            id: socket_id.clone(),
                            message: err.to_string(),
                        },
                    );
                    let _ = app.emit(
                        WS_EVENT_CHANNEL,
                        WsBridgeEvent::Close {
                            id: socket_id.clone(),
                            code: 1006,
                            reason: err.to_string(),
                        },
                    );
                    manager.remove(&socket_id);
                    return;
                }
            };

            let _ = app.emit(WS_EVENT_CHANNEL, WsBridgeEvent::Open { id: socket_id.clone() });
            let (mut write, mut read) = ws_stream.split();
            let mut close_code: u16 = 1000;
            let mut close_reason = String::new();

            loop {
                tokio::select! {
                    cmd = rx.recv() => {
                        match cmd {
                            Some(WsCommand::Send(text)) => {
                                if write.send(Message::Text(text)).await.is_err() {
                                    close_code = 1006;
                                    break;
                                }
                            }
                            Some(WsCommand::Close(code, reason)) => {
                                close_code = code;
                                close_reason = reason.clone();
                                let _ = write.send(Message::Close(Some(CloseFrame {
                                    code: CloseCode::from(code),
                                    reason: reason.into(),
                                }))).await;
                                break;
                            }
                            None => break,
                        }
                    }
                    incoming = read.next() => {
                        match incoming {
                            Some(Ok(Message::Text(text))) => {
                                let _ = app.emit(
                                    WS_EVENT_CHANNEL,
                                    WsBridgeEvent::Message {
                                        id: socket_id.clone(),
                                        data: text.to_string(),
                                    },
                                );
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                let _ = write.send(Message::Pong(payload)).await;
                            }
                            Some(Ok(Message::Close(frame))) => {
                                if let Some(f) = frame {
                                    close_code = f.code.into();
                                    close_reason = f.reason.to_string();
                                }
                                break;
                            }
                            Some(Ok(_)) => {}
                            Some(Err(err)) => {
                                close_code = 1006;
                                close_reason = err.to_string();
                                let _ = app.emit(
                                    WS_EVENT_CHANNEL,
                                    WsBridgeEvent::Error {
                                        id: socket_id.clone(),
                                        message: close_reason.clone(),
                                    },
                                );
                                break;
                            }
                            None => break,
                        }
                    }
                }
            }

            manager.remove(&socket_id);
            let _ = app.emit(
                WS_EVENT_CHANNEL,
                WsBridgeEvent::Close {
                    id: socket_id,
                    code: close_code,
                    reason: close_reason,
                },
            );
        });

        Ok(())
    }

    pub fn send(&self, socket_id: &str, data: String) -> Result<(), String> {
        let guard = self.sockets.lock().map_err(|_| "ws lock poisoned".to_string())?;
        let tx = guard
            .get(socket_id)
            .ok_or_else(|| "WebSocket is not open".to_string())?;
        tx.send(WsCommand::Send(data))
            .map_err(|_| "WebSocket writer closed".to_string())
    }

    pub fn close(&self, socket_id: &str, code: Option<u16>, reason: Option<String>) {
        if let Ok(mut guard) = self.sockets.lock() {
            if let Some(tx) = guard.remove(socket_id) {
                let _ = tx.send(WsCommand::Close(code.unwrap_or(1000), reason.unwrap_or_default()));
            }
        }
    }

    pub fn close_all(&self) {
        if let Ok(mut guard) = self.sockets.lock() {
            for (_, tx) in guard.drain() {
                let _ = tx.send(WsCommand::Close(1000, "host changed".to_string()));
            }
        }
    }

    fn remove(&self, socket_id: &str) {
        if let Ok(mut guard) = self.sockets.lock() {
            guard.remove(socket_id);
        }
    }
}
