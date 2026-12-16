/** Reconcile an in-memory review with a fresh, server-owned preview. */
import type { BillPreview, BillRow, FundId } from '@deepseek-ai/dsh-true-north-expense/types'
import type { BillReview } from './store.ts'

/** Group only equivalent personal transactions, never mixed directions or currencies.
 * @param row - Statement facts before manual changes.
 * @returns A comparison key, or no key for protected rows.
 */
export function personalGroup(row: BillRow): string | undefined {
  if (
    !row.counterparty ||
    row.ignored ||
    row.refundOf ||
    row.previous ||
    row.internal ||
    row.similar ||
    row.state !== 'review' ||
    !row.matched?.some(id => id === 'default.external')
  )
    return
  return JSON.stringify([
    row.counterparty,
    row.direction,
    row.method,
    row.originalType,
    row.product,
    row.transaction.currency,
    row.status,
    row.note,
  ])
}

/** Preserve explicit choices only when the original order, amount and currency are unchanged.
 * @param review - Previous user decisions.
 * @param next - Replacement preview for the same input.
 * @returns Overrides and selected server row IDs for the replacement.
 */
export function reviewChoices(
  review: BillReview | undefined,
  next: BillPreview,
): Pick<BillReview, 'selected' | 'overrides'> {
  const before = review?.bundle?.value
  const byKey = new Map(before?.rows.filter(r => r.state !== 'duplicate').map(r => [r.importKey, r]))
  const priorSelection = new Set(review?.selected)
  const proposed = new Map(before?.proposed?.map(f => [f.id, f]))
  const remap = (id: FundId) => {
    const f = proposed.get(id)
    return f ? next.proposed?.find(n => n.name === f.name && n.kind === f.kind && n.currency === f.currency)?.id : id
  }
  const selected: BillReview['selected'] = []
  const overrides: BillReview['overrides'] = {}
  for (const row of next.rows) {
    if (row.ignored || row.state === 'invalid' || row.state === 'duplicate') continue
    const prior = byKey.get(row.importKey)
    const edit: BillReview['overrides'][string] = {}
    if (row.accountId) edit.accountId = row.accountId
    if (row.destination) edit.destination = row.destination
    let checked = !next.history && row.state === 'ready' && !row.similar
    if (
      prior &&
      review &&
      prior.transaction.amount === row.transaction.amount &&
      prior.transaction.currency === row.transaction.currency &&
      prior.transaction.transactionDateTime === row.transaction.transactionDateTime &&
      prior.previous?.revision === row.previous?.revision
    ) {
      const old = review.overrides[prior.rowId]
      const wasDefault = !before?.history && prior.state === 'ready' && !prior.similar
      if (priorSelection.has(prior.rowId) !== wasDefault) checked = priorSelection.has(prior.rowId)
      if (old && !row.refundOf && !prior.refundOf) {
        if (old.type) edit.type = old.type
        if (old.category) edit.category = old.category
        if (old.accountId !== prior.accountId) {
          if (old.accountId === null) edit.accountId = null
          else if (old.accountId) edit.accountId = remap(old.accountId) ?? null
          if (old.accountId && !edit.accountId) checked = false
        }
        if (old.regular || old.destination !== prior.destination) {
          delete edit.destination
          if (old.regular) edit.regular = true
          if (old.destination) {
            const target = remap(old.destination)
            if (target) edit.destination = target
            else checked = false
          }
        }
        if (old.link && row.matchingMove && row.matchingMove === prior.matchingMove) edit.link = true
      }
    } else if (before) checked = false
    if (Object.keys(edit).length) overrides[row.rowId] = edit
    if (checked) selected.push(row.rowId)
  }
  return { overrides, selected }
}
