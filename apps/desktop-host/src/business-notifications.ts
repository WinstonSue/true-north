/** Durable desktop deliveries wait for Electron's native show acknowledgement. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-notification-delivery'
import type { DeliveryInput, DeliveryOutcome } from '@deepseek-ai/dsh-true-north-notification-delivery/types'
import { parseDesktopNotificationRequest, parseDesktopNotificationResult, type DesktopNotificationId, type DesktopNotificationRequest, type DesktopNotificationCancel } from '@deepseek-ai/dsh-true-north-notification-delivery/desktop-protocol'

/** Process transport is injected so teardown and lost replies can be verified without spawning Electron. */
export interface DesktopNotificationTransport {
  /**
   * Write a bounded summary to the parent process.
   * @param request - Summary and native navigation target.
   * @returns confirmation that IPC accepted the write.
   */
  send(request: DesktopNotificationRequest | DesktopNotificationCancel): Promise<void>
  /**
   * Observe parent-process responses for this provider lifetime.
   * @param listener - Parser for main-process replies.
   * @returns listener removal.
   */
  subscribe(listener: (value: unknown) => void): () => void
}

/** Each pending send owns its signal listener and one settlement. */
export class DesktopNotificationBridge {
  private readonly pending = new Map<DesktopNotificationId, (outcome: DeliveryOutcome) => void>()
  private readonly writes = new Set<Promise<void>>()
  private closed = false

  /** @param transport - Parent-process IPC writer and receiver registration. */
  constructor(private readonly transport: DesktopNotificationTransport) {}

  /**
   * Admit a summary without treating an IPC write as native delivery.
   * @param input - Already authorized durable delivery input.
   * @param signal - Provider lifetime and configured delivery deadline.
   * @returns native show acknowledgement, rejection or an unknown outcome.
   */
  send(input: DeliveryInput, signal: AbortSignal): Promise<DeliveryOutcome> {
    if (this.closed || signal.aborted) return Promise.resolve({ status: 'unknown', reason: 'desktop-notification-unavailable' })
    const id = brandString<DesktopNotificationId>(randomUUID())
    const request = parseDesktopNotificationRequest({
      type: 'business-notification', id, title: input.title, body: input.body, target: input.target ?? null,
    })
    if (!request) return Promise.resolve({ status: 'failed', reason: 'desktop-notification-input-exceeds-native-protocol' })
    return new Promise((resolve) => {
      const settle = (outcome: DeliveryOutcome): void => {
        if (!this.pending.delete(id)) return
        signal.removeEventListener('abort', abort)
        if (outcome.status === 'unknown') {
          const cancellation = this.transport.send({ type: 'business-notification-cancel', id }).catch((_error: unknown) => {
            // The durable unknown outcome already prevents another send; Host exit also closes the native object.
          })
          this.writes.add(cancellation)
          void cancellation.finally(() => { this.writes.delete(cancellation) })
        }
        resolve(outcome)
      }
      const abort = (): void => { settle({ status: 'unknown', reason: 'desktop-notification-interrupted-before-receipt' }) }
      this.pending.set(id, settle)
      signal.addEventListener('abort', abort, { once: true })
      const write = Promise.resolve().then(() => this.pending.has(id) ? this.transport.send(request) : undefined)
        .catch((_error: unknown) => { settle({ status: 'unknown', reason: 'desktop-notification-ipc-write-unconfirmed' }) })
      this.writes.add(write)
      void write.finally(() => { this.writes.delete(write) })
    })
  }

  /**
   * Settle a pending send only for a valid, correlated native response.
   * @param value - Main-process IPC input; unrelated and malformed messages cannot settle a send.
   */
  accept(value: unknown): void {
    const result = parseDesktopNotificationResult(value)
    if (!result) return
    this.pending.get(result.id)?.(result.status === 'sent'
      ? { status: 'sent', messageId: result.messageId }
      : { status: result.status, reason: result.reason })
  }

  /**
   * Stop native send admission and retain unknown outcomes for every unresolved request.
   * @returns completion after unknown settlements and every admitted IPC write finish.
   */
  async close(): Promise<void> {
    this.closed = true
    for (const settle of [...this.pending.values()]) settle({ status: 'unknown', reason: 'desktop-notification-provider-stopped' })
    await Promise.allSettled([...this.writes])
  }
}

/**
 * Attach one native provider for each loaded delivery service lifetime.
 * @param ctx - Desktop Host application owner.
 * @param transport - Private Electron IPC transport.
 */
export function installDesktopNotifications(ctx: Context, transport: DesktopNotificationTransport): void {
  ctx.inject(['trueNorthNotificationDelivery'], (scope) => {
    const bridge = new DesktopNotificationBridge(transport)
    scope.effect(() => {
      const off = transport.subscribe((value) => { bridge.accept(value) })
      return async () => { off(); await bridge.close() }
    }, 'desktop notifications: drain replies and IPC writes')
    scope.effect(() => scope.trueNorthNotificationDelivery.registerProvider('desktop', {
      send: (input, _channel, signal) => bridge.send(input, signal),
    }), 'desktop notifications: native delivery provider')
  })
}
