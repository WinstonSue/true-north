/** Desktop Host authentication over the loopback application transport. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'

/** Stable Cordis plugin name. */
export const name = 'desktop-auth'

/** Services owning the local listener and signed session cookies. */
export const inject = ['webServer', 'connection']
export { listenForDevices, type DeviceListenerConfig } from './remote-listener.ts'

/**
 * Exchange the process token for the Electron-owned cookie without serving a browser application.
 * @param ctx - Desktop Host context with its loopback listener and Connection service.
 * @throws when a profile override exposes the Desktop Host outside the carrier's IPv4 loopback address.
 */
export function apply(ctx: Context): void {
  if (ctx.webServer.host !== '127.0.0.1') {
    throw new Error('desktop-app: the Desktop Host must listen on 127.0.0.1')
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/',
    handler(request, response) {
      if (request.method !== 'GET') {
        response.writeHead(405, { allow: 'GET' })
        response.end()
        return
      }
      if (ctx.connection.authorizeIndex(request, response)) {
        response.writeHead(204, { 'cache-control': 'no-store' })
        response.end()
      }
    },
  }), 'desktop-auth: launch-token exchange')
}
