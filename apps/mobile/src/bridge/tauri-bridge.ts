/** Native Tauri v2 bridge implementing ClientTransportHooks and ClientFileUploadHooks over Rust rustls + Keychain. */
import type { ConnectionWebSocket } from '@deepseek-ai/dsh-client-connection/client'
import type { PairedHost, PairedHostDirectory } from '@deepseek-ai/dsh-true-north-client-core/pairing'
import { bytesToBase64, randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { tauriInvoke, tauriListen } from './tauri-ipc.ts'
import type {
  ActiveHostTransport,
  MobileAppInfo,
  MobileBridge,
  PairExchangeRequest,
  SessionCheckResult,
  TlsProbeResult,
} from './types.ts'

interface RustFetchResponse {
  readonly status: number
  readonly headers: [string, string][]
  readonly bodyBase64: string
}

type RustWsEvent =
  | { readonly kind: 'open'; readonly id: string }
  | { readonly kind: 'message'; readonly id: string; readonly data: string }
  | { readonly kind: 'error'; readonly id: string; readonly message: string }
  | { readonly kind: 'close'; readonly id: string; readonly code: number; readonly reason: string }

interface WsEventMap {
  readonly open: object
  readonly error: object
  readonly close: object
  readonly message: { readonly data: unknown }
}

type Listener<K extends keyof WsEventMap> = (event: WsEventMap[K]) => void

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function bodyToBase64(body: BodyInit | null | undefined): Promise<string | undefined> {
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string') return bytesToBase64(new TextEncoder().encode(body))
  if (body instanceof Uint8Array) return bytesToBase64(body)
  if (body instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(body))
  if (ArrayBuffer.isView(body)) {
    return bytesToBase64(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
  }
  if (body instanceof Blob) {
    return bytesToBase64(new Uint8Array(await body.arrayBuffer()))
  }
  if (body instanceof ReadableStream) {
    const buffer = await new Response(body).arrayBuffer()
    return bytesToBase64(new Uint8Array(buffer))
  }
  const serialized = await new Response(body).arrayBuffer()
  return bytesToBase64(new Uint8Array(serialized))
}

function normalizeHeaders(input: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!input) return out
  const headers = new Headers(input)
  headers.forEach((value, key) => {
    out[key] = value
  })
  return out
}

class TauriWebSocket implements ConnectionWebSocket {
  private _readyState = 0
  private readonly listeners: {
    [K in keyof WsEventMap]: Set<{ fn: Listener<K>; once: boolean }>
  } = {
    open: new Set(),
    message: new Set(),
    error: new Set(),
    close: new Set(),
  }

  constructor(
    readonly id: string,
    hostId: string,
    url: string,
    private readonly onClosed: (id: string) => void,
  ) {
    void tauriInvoke('transport_ws_open', { socketId: id, hostId, url }).catch((error: unknown) => {
      this.dispatch('error', { message: error instanceof Error ? error.message : String(error) })
      this.dispatch('close', { code: 1006 })
    })
  }

  get readyState(): number {
    return this._readyState
  }

  send(data: string): void {
    if (this._readyState !== 1) return
    void tauriInvoke('transport_ws_send', { socketId: this.id, data }).catch(() => {
      this.dispatch('error', {})
    })
  }

  close(code?: number, reason?: string): void {
    if (this._readyState >= 2) return
    this._readyState = 2
    void tauriInvoke('transport_ws_close', {
      socketId: this.id,
      ...(code === undefined ? {} : { code }),
      ...(reason === undefined ? {} : { reason }),
    }).catch(() => {})
  }

  addEventListener<Event extends keyof WsEventMap>(
    event: Event,
    listener: Listener<Event>,
    options?: { readonly once?: boolean },
  ): void {
    this.listeners[event].add({ fn: listener, once: options?.once === true })
  }

  removeEventListener<Event extends keyof WsEventMap>(
    event: Event,
    listener: Listener<Event>,
  ): void {
    for (const entry of this.listeners[event]) {
      if (entry.fn === listener) {
        this.listeners[event].delete(entry)
        break
      }
    }
  }

  handleRustEvent(event: RustWsEvent): void {
    switch (event.kind) {
      case 'open':
        this._readyState = 1
        this.dispatch('open', {})
        break
      case 'message':
        this.dispatch('message', { data: event.data })
        break
      case 'error':
        this.dispatch('error', {})
        break
      case 'close':
        this._readyState = 3
        this.onClosed(this.id)
        this.dispatch('close', {})
        break
    }
  }

  private dispatch<K extends keyof WsEventMap>(
    kind: K,
    payload: WsEventMap[K],
  ): void {
    for (const entry of [...this.listeners[kind]]) {
      if (entry.once) this.listeners[kind].delete(entry)
      entry.fn(payload)
    }
  }
}

/** Create the production Tauri v2 native bridge. */
export function createTauriBridge(): MobileBridge {
  return {
    isNativeTauri: true,
    scanner: {
      async requestAccess() {
        const result = await tauriInvoke<{ camera: string }>('plugin:barcode-scanner|request_permissions')
        return result.camera === 'granted'
      },
      async scan() {
        const result = await tauriInvoke<{ content?: string }>('plugin:barcode-scanner|scan', {
          formats: ['QR_CODE'], cameraDirection: 'back', windowed: true,
        })
        return result.content ?? ''
      },
      cancel: () => tauriInvoke<void>('plugin:barcode-scanner|cancel'),
    },
    appInfo: () => tauriInvoke<MobileAppInfo>('app_info'),
    listHosts: () => tauriInvoke<PairedHostDirectory>('host_list'),
    selectHost: hostId => tauriInvoke<PairedHostDirectory>('host_select', { hostId }),
    renameHost: (hostId, name) => tauriInvoke<PairedHostDirectory>('host_rename', { hostId, name }),
    removeHost: hostId => tauriInvoke<PairedHostDirectory>('host_remove', { hostId }),
    probeTls: origin => tauriInvoke<TlsProbeResult>('pair_probe_tls', { origin }),
    exchangePairing: (input: PairExchangeRequest) => tauriInvoke<PairedHost>('pair_exchange', {
      origin: input.origin,
      token: input.token,
      name: input.name,
      caFingerprint256: input.caFingerprint256 ?? null,
    }),
    verifySession: hostId => tauriInvoke<SessionCheckResult>('host_verify_session', { hostId }),
    logoutHost: hostId => tauriInvoke<PairedHostDirectory>('host_logout', { hostId }),
    createTransport(host, onUnauthorized): ActiveHostTransport {
      const sockets = new Map<string, TauriWebSocket>()
      let disposed = false
      const unlistenPromise = tauriListen('tn-ws-event', (raw) => {
        if (typeof raw !== 'object' || raw === null || !('id' in raw) || !('kind' in raw)) return
        const event = raw as RustWsEvent
        sockets.get(event.id)?.handleRustEvent(event)
      })

      const nativeFetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
        init.signal?.throwIfAborted()
        const path = typeof input === 'string' ? input : input.toString()
        const bodyBase64 = await bodyToBase64(init.body)
        init.signal?.throwIfAborted()
        const response = await tauriInvoke<RustFetchResponse>('transport_fetch', {
          request: {
            hostId: host.id,
            path,
            method: (init.method ?? 'GET').toUpperCase(),
            headers: normalizeHeaders(init.headers),
            ...(bodyBase64 === undefined ? {} : { bodyBase64 }),
          },
        })
        if (response.status === 401 && !disposed) onUnauthorized()
        const bytes = response.bodyBase64 ? base64ToBytes(response.bodyBase64) : new Uint8Array(0)
        const headers = new Headers(response.headers)
        const body = response.status === 204 || response.status === 304 ? null : new Uint8Array(bytes)
        return new Response(body, { status: response.status, headers })
      }

      return {
        transport: {
          ownsHost: false,
          streamBaseUrl: host.origin,
          fetch: nativeFetch,
          createWebSocket(url: string) {
            const id = randomUUID()
            const socket = new TauriWebSocket(id, host.id, url, (closedId) => {
              sockets.delete(closedId)
            })
            sockets.set(id, socket)
            return socket
          },
        },
        fileUpload: {
          fetch: nativeFetch,
        },
        dispose() {
          disposed = true
          for (const socket of sockets.values()) socket.close(1000, 'transport disposed')
          sockets.clear()
          void unlistenPromise.then(unlisten => unlisten()).catch(() => {})
        },
      }
    },
    openExternalUrl(url: string): void {
      if (!URL.canParse(url)) return
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        window.open(parsed.href, '_blank', 'noopener,noreferrer')
      }
    },
  }
}
