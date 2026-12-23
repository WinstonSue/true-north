/** Remote browser credentials own distinct Peer scopes shared by their HTTP and WebSocket requests. */
import type { Context } from '@deepseek-ai/cordis'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { DeviceAuth, RemoteDeviceId } from './device-auth.ts'
import { Peer } from './peer.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Identity assigned by a remote listener after browser grant verification. */
    'remote-device': { readonly kind: 'remote-device'; readonly deviceId: RemoteDeviceId }
  }
}

/** One admission owner per Host, shared by every enabled remote listener. */
export class DeviceSessions {
  private readonly peers = new Map<RemoteDeviceId, PeerScope>()
  private readonly activity = new Map<RemoteDeviceId, { lastSeen: number; sockets: number }>()
  private epoch = 0
  private stopped = false
  private revoking: Promise<void> | undefined

  /** The listener owner stops this manager before replacing it or unloading its profile. */
  constructor(private readonly ctx: Context, private readonly auth: DeviceAuth) {}

  /** Check the grant on every admission, discarding reads that overlap revocation.
   * @param origin - configured HTTPS origin after request trust validation.
   * @param bearer - opaque browser cookie value.
   * @returns an active device Peer or undefined when access is denied.
   */
  async admit(origin: string, bearer: string): Promise<PeerScope | undefined> {
    while (this.revoking) await this.revoking
    if (this.stopped) return
    const epoch = this.epoch
    const device = await this.auth.authenticate(origin, bearer)
    if (epoch !== this.epoch) return this.admit(origin, bearer)
    if (!device || device.expiresAt <= Date.now()) return
    const activity = this.activity.get(device.id) ?? { lastSeen: 0, sockets: 0 }
    activity.lastSeen = Date.now()
    this.activity.set(device.id, activity)
    const existing = this.peers.get(device.id)
    if (existing) return existing
    const peer = new Peer(this.ctx, { principal: { kind: 'remote-device', deviceId: device.id } })
    this.peers.set(device.id, peer)
    peer.ctx.effect(() => {
      let timer: NodeJS.Timeout
      const expire = (): void => {
        const remaining = device.expiresAt - Date.now()
        if (remaining > 0) {
          timer = setTimeout(expire, Math.min(remaining, 0x7fffffff)).unref()
          return
        }
        void peer.dispose().catch((error: unknown) => { console.error('Remote device expiry failed', error) })
      }
      expire()
      return () => {
        clearTimeout(timer)
        this.peers.delete(device.id)
        this.activity.delete(device.id)
      }
    }, 'client-connection: expire remote device')
    return peer
  }

  /** Record a successfully dispatched device WebSocket until it closes.
   * @param peer - device admitted on this listener.
   * @returns callback to run on socket close.
   */
  track(peer: PeerScope): () => void {
    const activity = peer.principal.kind === 'remote-device' && this.activity.get(peer.principal.deviceId)
    if (!activity) throw new Error('Missing device session')
    activity.sockets++
    return () => {
      activity.sockets--
      activity.lastSeen = Date.now()
    }
  }

  /** Inspect activity observed during this Host lifetime.
   * @param id - device recorded by the grant authority.
   * @returns live connectivity and last known contact.
   */
  status(id: RemoteDeviceId): { online: boolean; lastSeen: number | undefined } {
    const activity = this.activity.get(id)
    return { online: Boolean(activity?.sockets), lastSeen: activity?.lastSeen }
  }

  /** Close affected scopes and remove persistent authorization before admitting more requests.
   * @param target - one remote device or all of them.
   */
  async revoke(target: RemoteDeviceId | 'all'): Promise<void> {
    while (this.revoking) await this.revoking
    this.epoch++
    const pending = Promise.withResolvers<void>()
    this.revoking = pending.promise
    try {
      const closing = Array.from(this.peers, ([id, peer]) =>
        target === 'all' || target === id ? peer.dispose() : Promise.resolve())
      await Promise.all([...closing, this.auth.revoke(target)])
    } catch (error) {
      await this.stop()
      throw error
    } finally {
      this.revoking = undefined
      pending.resolve()
    }
  }

  /** Close all streams and discard invitations while preserving durable grants. */
  async stop(): Promise<void> {
    this.stopped = true
    this.epoch++
    this.auth.reset()
    await Promise.all(Array.from(this.peers.values(), peer => peer.dispose()))
  }
}
