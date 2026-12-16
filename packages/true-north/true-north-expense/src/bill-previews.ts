/** Instance-owned preview lifetime and explicit review of special statement rows. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { categoryTypes } from './categories.ts'
import { ExpenseInputError } from './validation.ts'
import type { BillPreview, BillPreviewId, BillRow, BillSelection, BillSource, Fund } from './types.ts'

/** Preview capacity and expiry owned by the product composition. */
export interface BillPreviewLimits {
  maxPreviews: number
  previewTtlMs: number
}

/** Server-owned preview values cannot be changed by mutating a returned UI object. */
export class BillPreviews {
  private readonly previews = new Map<
    BillPreviewId,
    { revision: number; expires: number; rows: BillRow[]; proposed: Fund[]; history: boolean; source: BillSource }
  >()

  constructor(
    private readonly limits: BillPreviewLimits,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Retain parsed rows and mark existing or repeated provider identities.
   * @param rows - Newly parsed statement rows.
   * @param existing - Provider identities already committed, including tombstones.
   * @param source - Explicit statement provider retained independently of editable classifications.
   * @param proposed - Missing accounts offered for creation.
   * @param revision - Rule revision used to prepare the preview.
   * @param history - Corrections require explicit opt-in.
   * @returns a detached preview with an explicit expiry.
   */
  create(
    rows: BillRow[],
    existing: Set<string>,
    source: BillSource,
    proposed: Fund[] = [],
    history = false,
    revision = 0,
  ): BillPreview {
    const now = this.now()
    for (const [id, preview] of this.previews) if (preview.expires <= now) this.previews.delete(id)
    for (const id of this.previews.keys()) {
      if (this.previews.size < this.limits.maxPreviews) break
      this.previews.delete(id)
    }
    const seen = new Set(existing)
    for (const row of rows)
      if (row.state !== 'invalid') {
        if (seen.has(row.importKey)) {
          row.state = 'duplicate'
          row.reason = 'duplicate'
        }
        seen.add(row.importKey)
      }
    const previewId = brandString<BillPreviewId>(randomUUID())
    const expires = now + this.limits.previewTtlMs
    this.previews.set(previewId, { revision, expires, rows, source, proposed, history })
    return {
      previewId,
      expiresAt: new Date(expires).toISOString(),
      rows: structuredClone(rows),
      proposed: structuredClone(proposed),
      history,
    }
  }

  /**
   * Resolve only selected server-owned amounts and explicitly reviewed classifications.
   * @param revision - Current rule configuration.
   * @param selection - Preview identity, selected row ids and permitted classification overrides.
   * @returns normalized rows and the preview's duplicate count before any ledger write.
   */
  select(
    selection: BillSelection,
    revision = 0,
  ): { rows: BillRow[]; duplicateCount: number; proposed: Fund[]; source: BillSource } {
    const preview = this.previews.get(selection.previewId)
    if (!preview || preview.revision !== revision || preview.expires <= this.now())
      throw new ExpenseInputError('previewExpired')
    if (preview.history !== !!selection.corrections) throw new ExpenseInputError('reviewRequired')
    const selected = new Set(selection.selectedRowIds)
    if (!selected.size) throw new ExpenseInputError('invalidSelection')
    const rows = preview.rows.filter(row => selected.has(row.rowId))
    if (rows.length !== selected.size) throw new ExpenseInputError('invalidSelection')
    const normalized = structuredClone(rows).map((row) => {
      if (row.ignored || row.state === 'invalid' || row.state === 'duplicate')
        throw new ExpenseInputError('invalidImportRow')
      const override = selection.overrides?.[row.rowId]
      if (override?.accountId === null) delete row.accountId
      else if (override?.accountId) row.accountId = override.accountId
      if (override?.regular) delete row.destination
      else if (override?.destination) row.destination = override.destination
      if (row.destination) {
        if (!row.accountId || row.refundOf) throw new ExpenseInputError('invalidSelection')
        return row
      }
      if ((row.internal || row.destinationLabel) && !override?.regular) throw new ExpenseInputError('reviewRequired')
      if (row.refundOf || (row.previous && !override?.type && !override?.category && !override?.regular)) return row
      if (override?.regular && row.internal && (!override.type || !override.category))
        throw new ExpenseInputError('reviewRequired')
      if (
        (row.reason === 'ambiguousAccount' || row.reason === 'creditReview') &&
        row.accountId &&
        row.direction &&
        ['收入', '支出'].includes(row.direction)
      )
        row.state = 'ready'
      if (row.state === 'review' && (!override?.type || !override.category))
        throw new ExpenseInputError('reviewRequired')
      const type = override?.type ?? row.transaction.type
      const category = override?.category ?? row.transaction.category
      if (
        !category.trim() ||
        (!Object.hasOwn(categoryTypes, category) && category !== row.transaction.category) ||
        (Object.hasOwn(categoryTypes, category) && categoryTypes[category] !== type)
      )
        throw new ExpenseInputError('categoryMismatch')
      return { ...row, transaction: { ...row.transaction, type, category } }
    })
    return {
      rows: normalized,
      proposed: preview.proposed,
      duplicateCount: preview.rows.filter(row => row.state === 'duplicate').length,
      source: preview.source,
    }
  }

  /** Release ephemeral previews after admitted operations have drained. */
  clear(): void {
    this.previews.clear()
  }
}
