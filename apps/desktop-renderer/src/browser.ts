/** Authenticated browser document. Host-rendered injections precede module evaluation. */
import '@deepseek-ai/dsh-client-ui-theme/brand-font.css'
import { AppWebEntry } from '@deepseek-ai/dsh-client-web'

const revision = document.querySelector<HTMLMetaElement>('meta[name="tn-device"]')?.content
const chinese = navigator.language.startsWith('zh')
const zh = {
  disconnected: '主设备连接已断开，正在重连。请保留未提交的内容。',
  update: '主设备已更新。请保存未提交的内容，然后刷新。',
  refresh: '刷新',
}
const en: typeof zh = {
  disconnected: 'Disconnected from the host. Reconnecting… Keep unsent changes.',
  update: 'The host was updated. Save any unsent changes before refreshing.',
  refresh: 'Refresh',
}
const messages = chinese ? zh : en
const banner = document.createElement('aside')
banner.setAttribute('role', 'status')
banner.style.cssText = 'position:fixed;z-index:2147483647;top:12px;left:50%;transform:translateX(-50%);background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:10px;padding:10px 16px;font:14px system-ui'
let changed = false
let gateway: WebSocket | undefined

function connectionStatus(online: boolean): void {
  if (!changed && online) {
    banner.remove()
    return
  }
  banner.textContent = changed ? messages.update : messages.disconnected
  if (changed) {
    const refresh = document.createElement('button')
    refresh.textContent = messages.refresh
    refresh.style.marginInlineStart = '12px'
    refresh.onclick = () => { location.reload() }
    banner.append(refresh)
  }
  document.body.append(banner)
}

async function verifySession(): Promise<void> {
  try {
    const response = await fetch('/auth/session', { cache: 'no-store', redirect: 'error' })
    if (response.status === 204) {
      changed = response.headers.get('X-TN-Revision') !== revision
      connectionStatus(gateway?.readyState === WebSocket.OPEN)
    }
    if (response.status === 401) {
      document.body.replaceChildren()
      location.replace('/pair')
    }
  } catch (error) {
    // The connection controller retries transient network failures.
    console.warn('Host session check unavailable', error)
  }
}

if (revision) {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/device-worker.js', { updateViaCache: 'none' })
      .catch((error: unknown) => { console.warn('Offline page unavailable', error) })
  }
  window.addEventListener('offline', () => { connectionStatus(false) })
  Object.assign(globalThis, {
    __DSH_TRANSPORT__: {
      ownsHost: false,
      createWebSocket(url: string) {
        const socket = new WebSocket(url)
        if (new URL(url, location.href).pathname === '/api/remote.mux') {
          gateway = socket
          socket.addEventListener('open', () => { void verifySession() }, { once: true })
          socket.addEventListener('close', () => {
            if (gateway !== socket) return
            gateway = undefined
            connectionStatus(false)
            void verifySession()
          }, { once: true })
        }
        return socket
      },
    },
  })
  window.addEventListener('pageshow', (event) => { if (event.persisted) void verifySession() })
  window.addEventListener('online', () => { void verifySession() })
}

const root = document.getElementById('root')
if (!root) throw new Error('Browser renderer: missing #root')
const entry = new AppWebEntry(root, { wordmark: document.title })
void entry.run()
