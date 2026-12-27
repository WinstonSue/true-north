/** One native resource stream owns committed Growth records for all organizer views. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { GrowthSnapshot } from '@deepseek-ai/dsh-true-north-growth/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Consistent organizer records; views derive their own filters. */ 'true-north-growth': GrowthSnapshot
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The organizer stream cannot currently be observed. */ 'growth/resource-failed': Record<string, never>
  }
}

/**
 * Supervise the native Growth watch without mirroring records into another client store.
 * @param ctx - Owner of the generated Growth Remote client.
 * @returns cancellation-safe native resource provider.
 */
export function growthResourceProvider(ctx: Context): ResourceProvider<'true-north-growth'> {
  return {
    protocol: 'true-north-growth',
    async *open(_address, { signal }) {
      const stream = ctx.remote.$stream<GrowthSnapshot>({
        name: 'true-north-growth',
        open: lifetime => ctx.remote.trueNorthGrowth.watch(lifetime),
        ended: () => new Error('Growth observation ended.'),
      })
      const abort = (): void => {
        void stream.dispose()
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        for await (const frame of stream) {
          if (signal.aborted) return
          yield { ok: true, value: frame.value }
          frame.accept()
        }
      } catch (error) {
        if (!signal.aborted)
          yield {
            ok: false,
            error:
              remoteErrorOf(error) ??
              new RemoteError(
                'growth/resource-failed',
                'Growth could not be observed; reconnect to retry.',
                {},
                { cause: error },
              ),
          }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
  }
}
