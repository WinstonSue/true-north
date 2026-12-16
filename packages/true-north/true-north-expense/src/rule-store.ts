/** Generation five persists user overrides separately from statement facts and posted money. */
import { z } from 'zod'
import type { EntityManager } from 'typeorm'
import { factoryRules } from './bill-rules.ts'
import { normalized } from './bill-accounts.ts'
import { ExpenseInputError, validateCategory } from './validation.ts'
import type { BillRule, BillRules, BillRuleSettings, BillRow } from './types.ts'

/** Executed once inside the ledger migration transaction. */
export const rulesSql = [
  'CREATE TABLE expense_rules(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, settings TEXT NOT NULL)',
  'CREATE TABLE expense_facts(import_key TEXT PRIMARY KEY, facts TEXT NOT NULL)',
  'ALTER TABLE expense_correction ADD COLUMN prior TEXT',
]
const text = z.string().trim().min(1)
const code = z.string().regex(/^[A-Z]{3}$/)
const schema = z.strictObject({
  id: text,
  name: text,
  enabled: z.boolean(),
  priority: z.number().int(),
  any: z.boolean(),
  action: z.enum(['income', 'expense', 'transfer', 'review', 'ignore', 'refund', 'assign']),
  conditions: z
    .array(
      z.strictObject({
        field: z.enum([
          'source',
          'counterparty',
          'product',
          'originalType',
          'direction',
          'method',
          'status',
          'note',
          'currency',
          'amount',
          'detail',
          'description',
        ]),
        op: z.enum(['equals', 'contains', 'excludes', 'starts', 'ends', 'between']),
        value: text,
      }),
    )
    .min(1),
  origin: text.optional(),
  target: text.optional(),
  category: text.optional(),
  fromLabel: text.optional(),
  toLabel: text.optional(),
  tag: text.optional(),
  transferIfOwned: text.optional(),
  refundMarker: text.optional(),
  refundMerchants: text.optional(),
  skipClosedRefunds: z.boolean().optional(),
  acceptedStatus: text.optional(),
})
const settings = z.strictObject({ edits: z.array(schema), currency: code, common: z.array(code) })
function invalid(): never {
  throw new ExpenseInputError('invalidSelection')
}
/** Validate an editable rule before test or storage.
 * @param rule - Untrusted draft.
 */
export function checkRule(rule: BillRule): void {
  if (!schema.safeParse(rule).success) invalid()
  if (
    (rule.transferIfOwned && rule.action !== 'income') ||
    ((rule.refundMarker || rule.refundMerchants || rule.skipClosedRefunds) && rule.action !== 'refund')
  )
    invalid()
  for (const value of [rule.transferIfOwned, rule.acceptedStatus, rule.refundMarker, rule.refundMerchants])
    if (value?.split('|').some(v => !v.trim())) invalid()
  for (const c of rule.conditions) {
    const parts = c.value.split('|')
    if (
      c.field === 'amount' &&
      ((c.op !== 'equals' && c.op !== 'between') || !parts.every(p => Number.isFinite(Number(p))))
    )
      invalid()
    if (parts.some(p => !p.trim())) invalid()
    if (
      c.op === 'between' &&
      (c.field !== 'amount' ||
        parts.length !== 2 ||
        !parts.every(p => Number.isFinite(Number(p))) ||
        Number(parts[0]) > Number(parts[1]))
    )
      invalid()
  }
  if (rule.action === 'transfer' && (!(rule.target || rule.toLabel) || (!!rule.origin && rule.target === rule.origin)))
    invalid()
  if (rule.action === 'assign' && !rule.origin && !rule.fromLabel && !rule.category && !rule.tag) invalid()
  if (rule.category && (rule.action === 'expense' || rule.action === 'income'))
    validateCategory(rule.category, rule.action)
}
/** Load the current editable configuration and active defaults.
 * @param db - Ledger reader.
 * @returns User overrides and revision for optimistic editing.
 */
export async function readRules(db: EntityManager): Promise<BillRules> {
  const [row]: { revision: number; settings: string }[] = await db.query('SELECT * FROM expense_rules WHERE id=1')
  const values = row
    ? settings.parse(JSON.parse(row.settings))
    : { edits: [], currency: 'CNY', common: ['CNY', 'USD', 'HKD', 'EUR', 'JPY', 'GBP', 'SGD', 'AUD', 'CAD', 'CHF'] }
  const aliases: BillRules['aliases'] = await db.query('SELECT * FROM expense_alias ORDER BY currency,label')
  return {
    ...values,
    edits: values.edits as BillRule[],
    aliases,
    revision: row?.revision ?? 0,
    defaults: structuredClone(factoryRules),
  }
}
/** Replace user choices atomically after revision validation in the ledger writer.
 * @param db - Transaction manager.
 * @param input - Complete settings without factory definitions.
 * @param revision - New revision.
 */
export async function writeRules(db: EntityManager, input: BillRuleSettings, revision: number): Promise<void> {
  const { aliases, ...prefs } = input
  const parsed = settings.safeParse(prefs)
  if (
    !parsed.success ||
    !z.array(z.strictObject({ currency: code, label: text, fund: text })).safeParse(aliases).success
  )
    invalid()
  if (new Set(prefs.edits.map(r => r.id)).size !== prefs.edits.length) invalid()
  const funds: { id: string; currency: string }[] = await db.query('SELECT id,currency FROM expense_fund')
  const currencies = new Map(funds.map(f => [f.id, f.currency]))
  for (const r of prefs.edits) {
    checkRule(r)
    if ((r.origin && !currencies.has(r.origin)) || (r.target && !currencies.has(r.target))) invalid()
    if (r.target && r.origin && currencies.get(r.target) !== currencies.get(r.origin)) invalid()
  }
  await db.query('DELETE FROM expense_alias')
  const seen = new Set<string>()
  for (const a of aliases) {
    const label = normalized(a.label)
    if (!label || currencies.get(a.fund) !== a.currency || seen.has(a.currency + label)) invalid()
    seen.add(a.currency + label)
    await db.query('INSERT INTO expense_alias(currency,label,fund) VALUES(?,?,?)', [a.currency, label, a.fund])
  }
  await db.query('INSERT OR REPLACE INTO expense_rules VALUES(1,?,?)', [revision, JSON.stringify(parsed.data)])
}
const factSchema = z.object({
  direction: z.string().optional(),
  note: z.string().optional(),
  product: z.string().optional(),
  method: z.string().optional(),
  originalType: z.string(),
  counterparty: z.string(),
  status: z.string(),
  original: z.string().optional(),
})
/** Retain only provider fields needed to re-evaluate a posted transaction.
 * @param row - Confirmed statement record.
 * @returns Serialized facts with no account assignments.
 */
export function facts(row: BillRow): string {
  return JSON.stringify(factSchema.parse(row))
}
/** Restore statement fields without replacing amount, identity or date.
 * @param row - Historical preview.
 * @param raw - Stored provider details.
 */
export function restoreFacts(row: BillRow, raw: string): void {
  Object.assign(row, factSchema.parse(JSON.parse(raw)))
}
