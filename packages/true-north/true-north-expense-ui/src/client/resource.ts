/** Filtered ledger snapshots through native resources and stream recovery. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { FundId, ExpenseFilters, ExpenseSnapshot } from '@deepseek-ai/dsh-true-north-expense/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { /** Committed, filtered personal ledger. */ 'true-north-expense': ExpenseSnapshot }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap { /** The ledger stream could not be observed. */ 'expense/resource-failed': Record<string, never> }
}

function filters(address: string): ExpenseFilters {
  const query = new URL(address).searchParams
  const type = query.get('type')
  const period = query.get('period')
  const currency = query.get('currency')
  const from = query.get('from')
  const to = query.get('to')
  const fund = query.get('fund')
  return { ...(fund ? { accountId:fund==='unassigned'?null:brandString<FundId>(fund) }:{}), ...(currency ? { currency: currency === 'unknown' ? null : currency } : {}),
    ...(type === 'income' || type === 'expense' ? { type } : {}),
    ...(period === 'daily' || period === 'weekly' || period === 'monthly' || period === 'yearly' ? { period } : {}),
    ...(from ? { from } : {}), ...(to ? { to } : {}),
    categories: query.getAll('category'), tags: query.getAll('tag'), query: query.get('q') ?? '',
  }
}

/**
 * Register native observation of the current ledger filter.
 * @param ctx - Client owner of the generated ledger Remote API.
 * @returns the resource provider with native reconnect supervision.
 */
export function expenseResourceProvider(ctx: Context): ResourceProvider<'true-north-expense'> {
  return { protocol: 'true-north-expense', async *open(address, { signal }) {
    const filter = filters(address)
    const stream = ctx.remote.$stream<ExpenseSnapshot>({ name: 'true-north-expense',
      open: lifetime => ctx.remote.trueNorthExpense.watch(filter, lifetime), ended: () => new Error('Ledger observation ended') })
    const abort = (): void => { void stream.dispose() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      for await (const frame of stream) { if (signal.aborted) return; yield { ok: true, value: frame.value }; frame.accept() }
    } catch (error) {
      if (!signal.aborted) yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('expense/resource-failed', 'Ledger read failed', {}) }
    } finally { signal.removeEventListener('abort', abort); await stream.dispose() }
  } }
}
