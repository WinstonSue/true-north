import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { AccountFilterOptions, AccountList } from '@deepseek-ai/dsh-true-north-accounts/types'

/** Summary-only data rendered by the account page. */
export interface AccountsPageData {
  entries: AccountList
  options: AccountFilterOptions
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Local account metadata; recovery hints are excluded. */
    'true-north-accounts': AccountsPageData
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The account-directory resource could not be observed. */
    'accounts/resource-failed': Record<string, never>
  }
}

/** Bind account resources to the native Remote stream and reconnect supervisor.
 * @param ctx - Client composition containing the generated account API.
 * @returns the summary resource provider.
 */
export function accountsResourceProvider(ctx: Context): ResourceProvider<'true-north-accounts'> {
  return {
    protocol: 'true-north-accounts',
    async *open(address, { signal }) {
      const parameters = new URL(address).searchParams
      const filter = {
        keyword: parameters.get('q') ?? '', platform: parameters.get('platform') ?? '',
        tag: parameters.get('tag') ?? '', page: Number(parameters.get('page') ?? 1), pageSize: 20,
      }
      const stream = ctx.remote.$stream<AccountList>({
        name: 'true-north-accounts',
        open: lifetime => ctx.remote.trueNorthAccounts.watch(filter, lifetime),
        ended: () => new Error('Account directory observation ended'),
      })
      const abort = (): void => { void stream.dispose() }
      signal.addEventListener('abort', abort, { once: true })
      const aborted = (): boolean => signal.aborted
      try {
        for await (const frame of stream) {
          if (aborted()) return
          const options = await ctx.remote.trueNorthAccounts.options()
          if (aborted()) return
          if (!options.ok) { yield { ok: false, error: options.error }; continue }
          yield { ok: true, value: { entries: frame.value, options: options.value } }
          frame.accept()
        }
      } catch (error) {
        if (!aborted()) yield {
          ok: false,
          error: remoteErrorOf(error) ?? new RemoteError('accounts/resource-failed', 'Account directory read failed', {}),
        }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
  }
}
