/** Native inventory resource stream. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { InventorySnapshot } from '@deepseek-ai/dsh-true-north-inventory/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Committed local inventory shared by the three inventory views. */
    'true-north-inventory': InventorySnapshot
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Inventory stream could not be observed. */
    'inventory/resource-failed': Record<string, never>
  }
}

/**
 * Bind inventory changes to the native resource and reconnect supervisor.
 * @param ctx - Client context with the generated inventory Remote API.
 * @returns the inventory resource provider.
 */
export function inventoryResourceProvider(ctx: Context): ResourceProvider<'true-north-inventory'> {
  return {
    protocol: 'true-north-inventory',
    async *open(_address, { signal }) {
      const stream = ctx.remote.$stream<InventorySnapshot>({
        name: 'true-north-inventory',
        open: lifetime => ctx.remote.trueNorthInventory.watch(lifetime),
        ended: () => new Error('Inventory observation ended'),
      })
      const abort = (): void => { void stream.dispose() }
      signal.addEventListener('abort', abort, { once: true })
      try {
        for await (const frame of stream) {
          if (signal.aborted) return
          yield { ok: true, value: frame.value }
          frame.accept()
        }
      } catch (error) {
        if (!signal.aborted) yield { ok: false, error: remoteErrorOf(error)
          ?? new RemoteError('inventory/resource-failed', 'Inventory read failed', {}) }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
  }
}
