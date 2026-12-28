/**
 * Same-origin web client and standalone browser preview bridge.
 * Used when `apps/mobile` runs outside a Tauri WebView (e.g. `pnpm run dev:mobile` or automated E2E against a real host).
 */
import { productVersion } from '../product-version.ts'
import {
  pairedHostDirectorySchema,
  type PairedHost,
  type PairedHostDirectory,
} from '@deepseek-ai/dsh-true-north-client-core/pairing'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type {
  ActiveHostTransport,
  MobileAppInfo,
  MobileBridge,
  PairExchangeRequest,
  SessionCheckResult,
  TlsProbeResult,
} from './types.ts'

const STORAGE_KEY = 'true-north.mobile.hosts.v1'

function loadDirectory(): PairedHostDirectory {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { version: 1, selectedId: null, hosts: [] }
    const parsed = pairedHostDirectorySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : { version: 1, selectedId: null, hosts: [] }
  } catch (_error) {
    return { version: 1, selectedId: null, hosts: [] }
  }
}

function saveDirectory(directory: PairedHostDirectory): PairedHostDirectory {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(directory))
  } catch (_error) {
    // Storage quota or private mode failure stays in-memory for the active session.
  }
  return directory
}

function resolveBrowserUrl(origin: string, input: string | URL): string {
  const target = typeof input === 'string' ? input : input.toString()
  if (target.startsWith('https://') || target.startsWith('http://')) return target
  const normalized = target.startsWith('/') ? target : `/${target}`
  return `${origin}${normalized}`
}

/** Use the host cookie at /m/ and the saved host directory in standalone previews. */
export function createBrowserBridge(): MobileBridge {
  const revision = document.querySelector<HTMLMetaElement>('meta[name="tn-mobile-web"]')?.content
  const now = Date.now()
  const hosted: PairedHostDirectory | undefined = revision ? {
    version: 1, selectedId: 'web',
    hosts: [{ id: 'web', origin: location.origin, name: location.host, pairedAt: now, lastConnectedAt: now }],
  } : undefined
  let directory = hosted ?? loadDirectory()
  let dismissed: string | null = null

  const persist = (next: PairedHostDirectory): PairedHostDirectory => {
    if (hosted) throw new Error('The browser is bound to this host')
    directory = saveDirectory(next)
    return directory
  }

  return {
    isNativeTauri: false,
    appInfo(): Promise<MobileAppInfo> {
      return Promise.resolve({ version: productVersion, platform: hosted ? 'web' : /Android/i.test(navigator.userAgent) ? 'android' : 'ios-preview' })
    },
    listHosts(): Promise<PairedHostDirectory> {
      directory = hosted ?? loadDirectory()
      return Promise.resolve(directory)
    },
    selectHost(hostId: string | null): Promise<PairedHostDirectory> {
      return Promise.resolve(persist({ ...directory, selectedId: hostId }))
    },
    renameHost(hostId: string, name: string): Promise<PairedHostDirectory> {
      const trimmed = name.trim()
      if (!trimmed) return Promise.reject(new Error('Host name must not be empty'))
      return Promise.resolve(persist({
        ...directory,
        hosts: directory.hosts.map(h => h.id === hostId ? { ...h, name: trimmed } : h),
      }))
    },
    removeHost(hostId: string): Promise<PairedHostDirectory> {
      const remaining = directory.hosts.filter(h => h.id !== hostId)
      const selectedId = directory.selectedId === hostId ? (remaining[0]?.id ?? null) : directory.selectedId
      return Promise.resolve(persist({ ...directory, selectedId, hosts: remaining }))
    },
    probeTls(origin: string): Promise<TlsProbeResult> {
      return Promise.resolve({
        origin,
        systemTrusted: true,
        caFingerprint256: null,
        caFingerprintFormatted: null,
        chainLength: 0,
      })
    },
    async exchangePairing(input: PairExchangeRequest): Promise<PairedHost> {
      if (hosted) throw new Error('Use the host invitation link')
      const response = await fetch(`${input.origin}/auth/exchange`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: input.token,
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
      })
      if (response.status !== 204) {
        throw new Error(`Pairing failed with HTTP ${String(response.status)}`)
      }
      const now = Date.now()
      const existing = directory.hosts.find(h => h.origin === input.origin)
      const host: PairedHost = existing
        ? {
          ...existing,
          name: input.name.trim() || existing.name,
          ...(input.caFingerprint256 ? { caFingerprint256: input.caFingerprint256 } : {}),
          lastConnectedAt: now,
        }
        : {
          id: randomUUID(),
          name: input.name.trim() || new URL(input.origin).host,
          origin: input.origin,
          ...(input.caFingerprint256 ? { caFingerprint256: input.caFingerprint256 } : {}),
          pairedAt: now,
          lastConnectedAt: now,
        }
      const hosts = existing
        ? directory.hosts.map(h => h.id === existing.id ? host : h)
        : [...directory.hosts, host]
      persist({ version: 1, selectedId: host.id, hosts })
      return host
    },
    async verifySession(hostId: string): Promise<SessionCheckResult> {
      const host = directory.hosts.find(h => h.id === hostId)
      if (!host) return { authenticated: false, status: 401, revision: null }
      const response = await fetch(`${host.origin}/auth/session`, {
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
      })
      const latest = response.headers.get('X-TN-Mobile-Revision')
      if (hosted && response.status === 401) location.replace('/pair?next=/m/')
      if (hosted && response.status === 204 && latest && latest !== revision && latest !== dismissed) {
        dismissed = latest
        window.dispatchEvent(new Event('tn-mobile-update'))
      }
      return {
        authenticated: response.status === 204,
        status: response.status,
        revision: hosted ? latest : response.headers.get('X-TN-Revision'),
      }
    },
    async logoutHost(hostId: string): Promise<PairedHostDirectory> {
      const host = directory.hosts.find(h => h.id === hostId)
      if (hosted) {
        const response = await fetch('/auth/logout', { method: 'POST', redirect: 'error', cache: 'no-store' })
        if (!response.ok && response.status !== 401) throw new Error('HTTP ' + String(response.status))
        location.replace('/pair?next=/m/')
        return { version: 1, selectedId: null, hosts: [] }
      }
      if (host) {
        try {
          await fetch(`${host.origin}/auth/logout`, {
            method: 'POST',
            credentials: 'include',
            cache: 'no-store',
            redirect: 'error',
          })
        } catch (_error) {
          // Always clear local host entry even if host is unreachable.
        }
      }
      return this.removeHost(hostId)
    },
    createTransport(host, onUnauthorized): ActiveHostTransport {
      const sockets = new Set<WebSocket>()
      const bridgedFetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
        const url = resolveBrowserUrl(host.origin, input)
        const response = await fetch(url, { ...init, credentials: 'include' })
        if (response.status === 401) {
          onUnauthorized()
          if (hosted) location.replace('/pair?next=/m/')
        }
        return response
      }
      return {
        transport: {
          ownsHost: false,
          streamBaseUrl: host.origin,
          fetch: bridgedFetch,
          createWebSocket(url: string) {
            const ws = new WebSocket(url)
            sockets.add(ws)
            ws.addEventListener('close', () => { sockets.delete(ws) }, { once: true })
            return ws
          },
        },
        fileUpload: {
          fetch: bridgedFetch,
        },
        dispose() {
          for (const ws of sockets) ws.close(1000, 'transport disposed')
          sockets.clear()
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
