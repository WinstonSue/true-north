/** Electron owns notification objects until they close or their Host lifetime ends. */
import type { DesktopNotificationId, DesktopNotificationRequest, DesktopNotificationResult } from '@deepseek-ai/dsh-true-north-notification-delivery/desktop-protocol'

/** Native object operations needed by one business notification. */
export interface BusinessNotificationObject {
  /**
   * Observe one native lifecycle event.
   * @param event - Native presentation, rejection, dismissal or user activation.
   * @param listener - One-shot callback; native event arguments are not consumed.
   */
  once(event: 'show' | 'failed' | 'close' | 'click', listener: () => void): void
  /** Present the allocated notification. */
  show(): void
  /** Close the allocated notification. */
  close(): void
  /** Remove listeners owned by this allocated notification. */
  removeAllListeners(): void
}
/** Electron capabilities are injected for deterministic show, failure and teardown tests. */
export interface BusinessNotificationPorts {
  /**
   * Inspect native platform support without allocating a notification.
   * @returns whether native notifications can be created on this platform.
   */
  supported(): boolean
  /**
   * Allocate an unshown native notification.
   * @param title - Authorized summary title.
   * @param body - Authorized summary body.
   * @returns an unshown native notification.
   */
  create(title: string, body: string): BusinessNotificationObject
  /**
   * Follow an explicit notification click without confirming a business command.
   * @param target - User-selected native entity, or absence to focus the application.
   */
  open(target: string | null): void
}

/** A show event confirms presentation, while interruption before it leaves an unknown outcome. */
export class DesktopBusinessNotifications {
  private readonly active = new Map<DesktopNotificationId, () => void>()
  private closed = false

  /** @param ports - Native notification allocation and user-click navigation. */
  constructor(private readonly ports: BusinessNotificationPorts) {}

  /**
   * Present one authorized summary and retain the click target until native closure.
   * @param request - Validated Host request.
   * @param signal - Owning Host process lifetime.
   * @returns sent only after the native show event, otherwise rejection or an unknown outcome.
   */
  show(request: DesktopNotificationRequest, signal: AbortSignal): Promise<DesktopNotificationResult> {
    const failure = (status: 'failed' | 'unknown', reason: string): DesktopNotificationResult => ({ type: 'business-notification-result', id: request.id, status, reason })
    if (this.closed || signal.aborted) return Promise.resolve(failure('unknown', 'desktop-notification-stopping'))
    if (!this.ports.supported()) return Promise.resolve(failure('failed', 'desktop-notifications-unsupported'))
    if (this.active.has(request.id)) return Promise.resolve(failure('unknown', 'desktop-notification-already-admitted'))
    let notification: BusinessNotificationObject
    try { notification = this.ports.create(request.title, request.body) }
    catch (_error) { return Promise.resolve(failure('failed', 'desktop-notification-creation-failed')) }
    return new Promise((resolve) => {
      let settled = false
      const settle = (result: DesktopNotificationResult): void => {
        if (settled) return
        settled = true; resolve(result)
      }
      const release = (): void => {
        this.active.delete(request.id)
        signal.removeEventListener('abort', abort)
        notification.removeAllListeners()
      }
      const abort = (): void => {
        settle(failure('unknown', 'desktop-notification-host-stopped-before-receipt'))
        release()
        try { notification.close() } catch (error) { console.warn('desktop notification close failed', error) }
      }
      this.active.set(request.id, abort)
      signal.addEventListener('abort', abort, { once: true })
      notification.once('show', () => { settle({ type: 'business-notification-result', id: request.id, status: 'sent', messageId: request.id }) })
      notification.once('failed', () => { settle(failure('failed', 'desktop-notification-native-rejection')); abort() })
      notification.once('close', () => { settle(failure('unknown', 'desktop-notification-closed-before-receipt')); release() })
      notification.once('click', () => {
        settle(failure('unknown', 'desktop-notification-clicked-before-receipt'))
        try { this.ports.open(request.target) }
        catch (error) { console.warn('desktop notification navigation failed', error) }
        finally {
          release()
          try { notification.close() } catch (error) { console.warn('desktop notification close failed', error) }
        }
      })
      try { notification.show() }
      catch (_error) { settle(failure('unknown', 'desktop-notification-show-unconfirmed')); abort() }
    })
  }

  /** Close all native objects before the application releases its windows. */
  close(): void {
    this.closed = true
    for (const abort of [...this.active.values()]) abort()
  }

  /**
   * Withdraw one unconfirmed native presentation while retaining its unknown delivery outcome.
   * @param id - One unconfirmed request cancelled by its provider lifetime.
   */
  cancel(id: DesktopNotificationId): void { this.active.get(id)?.() }
}
