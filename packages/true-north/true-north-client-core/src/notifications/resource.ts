/** Native resources observe one bounded inbox page instead of mirroring the full history. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { InboxSnapshot } from '@deepseek-ai/dsh-true-north-notifications/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { /** Bounded inbox rows with global unread count. */ 'true-north-notifications': InboxSnapshot }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap { /** The inbox stream could not be read. */ 'notifications/resource-failed': Record<string, never> }
}

/**
 * Observe updates while loading only the requested page.
 * @param ctx - Generated Remote owner.
 * @returns cancellation-safe native provider.
 */
export function inboxResource(ctx: Context): ResourceProvider<'true-north-notifications'> {
  return { protocol: 'true-north-notifications', async *open(address, { signal }) {
    const raw = new URL(address).searchParams.get('offset') ?? '0', offset = Number(raw)
    if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(offset)) { yield { ok: false, error: new RemoteError('notifications/resource-failed', 'The inbox page offset is invalid.', {}) }; return }
    const isAborted = (): boolean => signal.aborted
    if (isAborted()) return
    const stream = ctx.remote.$stream<InboxSnapshot>({ name: 'true-north-notifications', open: lifetime => ctx.remote.trueNorthNotifications.watch(lifetime), ended: () => new Error('Inbox observation ended.') })
    const abort = () => { void stream.dispose() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      for await (const frame of stream) {
        if (isAborted()) return
        const page = offset === 0 ? { ok: true as const, value: frame.value } : await ctx.remote.trueNorthNotifications.page(offset)
        if (isAborted()) return
        if (!page.ok) throw page.error
        yield { ok: true, value: page.value }; frame.accept()
      }
    } catch (error) { if (!isAborted()) yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('notifications/resource-failed', 'The inbox could not be loaded. Reconnect to retry.', {}, { cause: error }) } }
    finally { signal.removeEventListener('abort', abort); await stream.dispose() }
  } }
}
