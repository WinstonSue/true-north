/** One native resource owns automatic reconnection and current automation reads. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { AutomationOperationId, AutomationSnapshot } from '@deepseek-ai/dsh-true-north-automation/types'
import type { DeliveryPage, DeliverySnapshot } from '@deepseek-ai/dsh-true-north-notification-delivery/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { /** Current rules, operations and connection metadata. */ 'true-north-automation': AutomationSnapshot }
  interface ResourceProtocolMap { /** Operation-scoped delivery history and unknown outcome count. */ 'true-north-automation-deliveries': DeliveryPage }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap { /** Automation observation could not be established. */ 'automation/resource-failed': Record<string, never> }
  interface RemoteErrorDetailsMap { /** The exact selected record disappeared before a human action. */ 'automation/selection-unavailable': Record<string, never> }
}

/**
 * Observe committed automation snapshots through the shared resource machinery.
 * @param ctx - Generated remote service owner.
 * @returns a cancellation-safe provider with transport recovery.
 */
export function automationResource(ctx: Context): ResourceProvider<'true-north-automation'> {
  return { protocol: 'true-north-automation', async *open(address, { signal }) {
    const operationId = new URL(address).searchParams.get('operationId')
    const isAborted = (): boolean => signal.aborted
    if (isAborted()) return
    const stream = ctx.remote.$stream<AutomationSnapshot>({ name: 'true-north-automation', open: lifetime => ctx.remote.trueNorthAutomation.watch(lifetime), ended: () => new Error('Automation observation ended.') })
    const abort = (): void => { void stream.dispose() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      for await (const frame of stream) {
        if (isAborted()) return
        let value = frame.value
        if (operationId && !value.operations.some(row => row.id === operationId)) {
          const operation = await ctx.remote.trueNorthAutomation.operation(brandString<AutomationOperationId>(operationId))
          if (isAborted()) return
          if (!operation.ok) throw operation.error
          if (operation.value) value = { ...value, operations: [operation.value, ...value.operations] }
        }
        yield { ok: true, value }
        frame.accept()
      }
    } catch (error) {
      if (!isAborted()) yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('automation/resource-failed', 'Automation records could not be loaded.', {}, { cause: error }) }
    } finally { signal.removeEventListener('abort', abort); await stream.dispose() }
  } }
}

/**
 * Read delivery pages for one operation, including notices and older unresolved outcomes.
 * @param ctx - Generated notification delivery remote owner.
 * @returns an operation-specific provider invalidated by committed delivery changes.
 */
export function automationDeliveryResource(ctx: Context): ResourceProvider<'true-north-automation-deliveries'> {
  return { protocol: 'true-north-automation-deliveries', async *open(address, { signal }) {
    const url = new URL(address), operationId = url.searchParams.get('operationId') ?? ''
    const before = url.searchParams.get('before'), filter = url.searchParams.get('filter') === 'unknown' ? 'unknown' : 'all'
    const isAborted = (): boolean => signal.aborted
    if (isAborted()) return
    const stream = ctx.remote.$stream<DeliverySnapshot>({ name: 'true-north-automation-deliveries',
      open: lifetime => ctx.remote.trueNorthNotificationDelivery.watch(lifetime), ended: () => new Error('Notification observation ended.') })
    const abort = (): void => { void stream.dispose() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      for await (const frame of stream) {
        const page = await ctx.remote.trueNorthNotificationDelivery.forOperation(operationId, before, filter)
        if (isAborted()) return
        if (!page.ok) throw page.error
        yield { ok: true, value: page.value }
        frame.accept()
      }
    } catch (error) {
      if (!isAborted()) yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('automation/resource-failed',
        'Notification deliveries could not be loaded.', {}, { cause: error }) }
    } finally { signal.removeEventListener('abort', abort); await stream.dispose() }
  } }
}
