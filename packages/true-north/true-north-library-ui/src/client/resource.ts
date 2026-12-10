/** Filtered library views use the native resource and reconnect supervisor. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { LibraryFolderId, LibraryQuery, LibrarySnapshot } from '@deepseek-ai/dsh-true-north-library/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Current library metadata, filtered by the owner address. */ 'true-north-library': LibrarySnapshot
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Library view observation could not continue. */ 'library/resource-failed': Record<string, never>
  }
}
/**
 * Observe filtered Library metadata through the native reconnecting resource supervisor.
 * @param ctx - Client owner of the generated library Remote API.
 * @returns the native reconnecting library resource provider.
 */
export function libraryResourceProvider(ctx: Context): ResourceProvider<'true-north-library'> {
  return {
    protocol: 'true-north-library',
    async *open(address, { signal }) {
      const params = new URL(address).searchParams,
        kind = params.get('kind'),
        folder = params.get('folder')
      const query: LibraryQuery = {
        keyword: params.get('q') ?? '',
        ...(kind === 'bookmark' || kind === 'document' || kind === 'video' ? { kind } : {}),
        ...(folder && folder !== 'all'
          ? { folderId: folder === 'unfiled' ? null : brandString<LibraryFolderId>(folder) }
          : {}),
      }
      const stream = ctx.remote.$stream<LibrarySnapshot>({
        name: 'true-north-library',
        open: lifetime => ctx.remote.trueNorthLibrary.watch(query, lifetime),
        ended: () => new Error('Library observation ended'),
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
            error: remoteErrorOf(error) ?? new RemoteError('library/resource-failed', 'Library read failed', {}),
          }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
  }
}
