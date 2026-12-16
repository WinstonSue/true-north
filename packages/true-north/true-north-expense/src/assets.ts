/** Single-currency accounts and journal entries committed with the ledger receipt. */
import { randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { transactionSchema, type TransactionRow } from './database.ts'
import { currencyDigits, normalizeCurrency, validateAmount } from './money.ts'
import { calendarDate, ExpenseInputError } from './validation.ts'
import type { AssetBook, AssetCommand, ExpenseCommandId, Fund, FundId, FundMove } from './types.ts'

/** Generation three leaves existing transaction identities and amounts untouched. */
export const assetSql = [
  `CREATE TABLE expense_fund (id TEXT PRIMARY KEY, name TEXT NOT NULL, institution TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('cash','bank','wallet','deposit','custom')), note TEXT NOT NULL,
    maturity TEXT NOT NULL, method TEXT NOT NULL, position INTEGER NOT NULL, currency TEXT NOT NULL,
    opening REAL NOT NULL, since TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1)`,
  'ALTER TABLE expense_transaction ADD COLUMN fund_id TEXT REFERENCES expense_fund(id)',
  `CREATE TABLE expense_move (id TEXT PRIMARY KEY, origin TEXT NOT NULL REFERENCES expense_fund(id),
    destination TEXT REFERENCES expense_fund(id), amount REAL NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL,
    import_key TEXT UNIQUE, undone INTEGER NOT NULL DEFAULT 0)`,
]

/** Ledger generation four preserves legacy adjustments and provider identities. */
export const journalSql = [
  'ALTER TABLE expense_fund ADD COLUMN pending INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE expense_move ADD COLUMN actual REAL',
  'ALTER TABLE expense_move ADD COLUMN correction TEXT',
  'ALTER TABLE expense_transaction ADD COLUMN refund_of TEXT',
  'CREATE TABLE expense_alias (currency TEXT, label TEXT, fund TEXT NOT NULL REFERENCES expense_fund(id), PRIMARY KEY(currency,label))',
  'CREATE TABLE expense_evidence (import_key TEXT PRIMARY KEY, movement TEXT NOT NULL REFERENCES expense_move(id))',
  `CREATE TABLE expense_correction (batch TEXT, at TEXT NOT NULL, record TEXT REFERENCES expense_transaction(id),
    revision INTEGER NOT NULL, fund TEXT, currency TEXT, movement TEXT, undone INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(batch,record))`,
]

function invalid(): never {
  throw new ExpenseInputError('invalidSelection')
}
function checkedBalance(n: number, currency: string, kind: Fund['kind']): number {
  if (kind === 'credit' && n < 0) return -validateAmount(-n, currency)
  return n === 0 ? 0 : validateAmount(n, currency)
}
function instant(at: string): string {
  const time = Date.parse(at)
  if (!Number.isFinite(time) || time > Date.now()) throw new ExpenseInputError('invalidDate')
  return new Date(time).toISOString()
}
function major(minor: bigint, currency: string): number {
  if (!Number.isSafeInteger(Number(minor))) throw new ExpenseInputError('invalidAmount')
  return Number(minor) / 10 ** currencyDigits(currency)
}

/**
 * Derive balances from all committed records, independent of list filters.
 * @param db - Ledger reader or active writer.
 * @param loaded - Complete transaction list when already loaded by the snapshot.
 * @returns balances and changes grouped by Shanghai calendar month.
 */
export async function assetBook(db: EntityManager, loaded?: TransactionRow[]): Promise<AssetBook> {
  const raw: (Omit<Fund, 'archived' | 'balance' | 'pending'> & {
    archived: number
    pending: number
    investment: number
    credit: number
  })[] = await db.query('SELECT * FROM expense_fund ORDER BY position,name')
  const funds: Fund[] = raw.map(({ credit, investment, ...row }) => ({
    ...row,
    kind: credit ? 'credit' : investment ? 'fundAccount' : row.kind,
    pending: Boolean(row.pending),
    archived: Boolean(row.archived),
    balance: row.opening,
  }))
  const moves: FundMove[] = await db.query(
    'SELECT id,origin,destination,amount,at,note,actual,correction FROM expense_move WHERE undone=0 ORDER BY at DESC, rowid DESC',
  )
  const byId = new Map(funds.map(f => [f.id, f]))
  const balances = new Map<FundId, bigint>()
  const months = new Map<string, Map<string, bigint>>()
  const factors = new Map(funds.map(f => [f.currency, 10 ** currencyDigits(f.currency)]))
  const now = Date.now()
  function post(id: FundId, at: string, amount: number, opening = false): void {
    const f = byId.get(id) ?? invalid()
    if (f.pending || (!opening && (at <= f.since || Date.parse(at) > now))) return
    const delta = BigInt(Math.round(amount * (factors.get(f.currency) ?? invalid())))
    balances.set(id, (balances.get(id) ?? 0n) + delta)
    const month = new Date(Date.parse(at) + 28800000).toISOString().slice(0, 7)
    const changes = months.get(f.currency) ?? new Map<string, bigint>()
    changes.set(month, (changes.get(month) ?? 0n) + delta)
    months.set(f.currency, changes)
  }
  const timeline: { at: string; apply: () => void }[] = []
  for (const f of funds) post(f.id, f.since, f.opening, true)
  if (funds.length) {
    const rows = loaded ?? (await db.getRepository(transactionSchema).find())
    for (const row of rows) {
      const id = row.accountId
      if (!id) continue
      const at = row.transactionDateTime.toISOString()
      timeline.push({ at, apply: () =>{  post(id, at, row.type === 'income' || row.refundOf ? row.amount : -row.amount) } })
    }
  }
  for (const m of moves.toReversed()) {
    timeline.push({
      at: m.at,
      apply: () => {
        if (m.actual != null) {
          const f = byId.get(m.origin) ?? invalid()
          const factor = factors.get(f.currency) ?? invalid()
          m.amount = major(BigInt(Math.round(m.actual * factor)) - (balances.get(f.id) ?? 0n), f.currency)
          f.confirmedAt = m.at
        }
        post(m.origin, m.at, m.destination ? -m.amount : m.amount)
        if (m.destination) post(m.destination, m.at, m.amount)
      },
    })
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at))
  for (const item of timeline) item.apply()
  for (const f of funds) f.balance = major(balances.get(f.id) ?? 0n, f.currency)
  const history: AssetBook['history'] = []
  const totals = Array.from(months, ([currency, changes]) => {
    let sum = 0n
    for (const month of [...changes.keys()].sort()) {
      sum += changes.get(month) ?? 0n
      history.push({ month, currency, balance: major(sum, currency) })
    }
    const cards = funds.filter(f => f.currency === currency && f.kind === 'credit' && !f.pending && !f.archived)
    const debt = cards.reduce((total, card) => {
      const value = balances.get(card.id) ?? 0n
      return value < 0n ? total - value : total
    }, 0n)
    return {
      currency,
      balance: major(sum, currency),
      ...(cards.length ? { assets: major(sum + debt, currency), debt: major(debt, currency) } : {}),
    }
  })
  const corrections = await db.query<NonNullable<AssetBook['corrections']>>(
    'SELECT batch AS id, count(*) AS count, at FROM expense_correction WHERE undone=0 GROUP BY batch ORDER BY at DESC',
  )
  return { funds, moves, totals, history, corrections }
}

/**
 * Validate and commit a reviewed asset operation.
 * @param db - Current transaction.
 * @param c - Confirmed operation.
 * @param key - Stable journal identity.
 * @param importKey - Original provider identity for imported transfers.
 * @returns affected account or journal identity.
 */
export async function writeAsset(
  db: EntityManager,
  c: Exclude<AssetCommand, { kind: 'undoCorrections' }>,
  key: ExpenseCommandId,
  importKey: string | null = null,
): Promise<string> {
  if (c.kind === 'openFund' || c.kind === 'editFund') {
    const d = c.details
    if (!d.name.trim() || !Number.isSafeInteger(d.position)) invalid()
    if (d.maturity) calendarDate(d.maturity)
    const params = [
      d.name.trim(),
      d.institution,
      d.kind === 'credit' || d.kind === 'fundAccount' ? 'custom' : d.kind,
      d.note,
      d.kind === 'deposit' ? d.maturity : '',
      d.method.trim(),
      d.position,
      Number(d.kind === 'fundAccount'),
    ]
    if (c.kind === 'openFund') {
      const currency = normalizeCurrency(c.currency) ?? invalid()
      const id = brandString<FundId>(randomUUID())
      await db.query(
        'INSERT INTO expense_fund(name,institution,kind,note,maturity,method,position,investment,id,currency,opening,since,credit) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [
          ...params,
          id,
          currency,
          checkedBalance(c.opening, currency, d.kind),
          instant(c.since),
          Number(d.kind === 'credit'),
        ],
      )
      return id
    }
    const fund = (await assetBook(db)).funds.find(f => f.id === c.id) ?? invalid()
    if ((fund.kind === 'credit') !== (d.kind === 'credit')) invalid()
    if (fund.revision !== c.revision || (c.archived && (fund.balance !== 0 || fund.pending))) invalid()
    if (fund.method !== d.method.trim() || c.archived) await db.query('DELETE FROM expense_alias WHERE fund=?', [c.id])
    await db.query(
      'UPDATE expense_fund SET name=?,institution=?,kind=?,note=?,maturity=?,method=?,position=?,investment=?,archived=?,revision=revision+1 WHERE id=?',
      [...params, Number(c.archived), c.id],
    )
    return c.id
  }
  if (c.kind === 'undoMove') {
    const rows: FundMove[] = await db.query('SELECT * FROM expense_move WHERE id=? AND undone=0', [c.id])
    if (!rows.length || rows[0]?.correction) invalid()
    const archived = await db.query<{ id: string }[]>('SELECT id FROM expense_fund WHERE archived=1 AND id IN (?,?)', [
      rows[0]?.origin,
      rows[0]?.destination,
    ])
    if (archived.length) throw new ExpenseInputError('archivedFund')
    await db.query('UPDATE expense_move SET undone=1 WHERE id=?', [c.id])
    return c.id
  }
  const origin = c.kind === 'transfer' ? c.origin : c.id
  const destination = c.kind === 'transfer' ? c.destination : null
  const at = c.kind === 'transfer' ? instant(c.at) : new Date().toISOString()
  let amount: number
  if (c.kind === 'transfer') {
    const accounts: Fund[] = await db.query(
      'SELECT currency,since FROM expense_fund WHERE archived=0 AND id IN (?,?)',
      [origin, destination],
    )
    const first = accounts[0] ?? invalid()
    if (accounts.length !== 2 || accounts[1]?.currency !== first.currency) invalid()

    amount = validateAmount(c.amount, first.currency)
  } else {
    const f = (await assetBook(db)).funds.find(row => row.id === origin && !row.archived) ?? invalid()
    if (f.balance !== c.expectedBalance) invalid()
    if (f.pending) {
      await db.query('UPDATE expense_fund SET pending=0,opening=?,since=?,revision=revision+1 WHERE id=?', [
        checkedBalance(c.actual, f.currency, f.kind),
        at,
        f.id,
      ])
      return f.id
    }
    if (at <= f.since) invalid()
    const scale = 10 ** currencyDigits(f.currency)
    amount = (Math.round(checkedBalance(c.actual, f.currency, f.kind) * scale) - Math.round(f.balance * scale)) / scale
    if (amount) validateAmount(Math.abs(amount), f.currency)
  }
  await db.query(
    'INSERT INTO expense_move(id,origin,destination,amount,at,note,import_key,actual) VALUES(?,?,?,?,?,?,?,?)',
    [key, origin, destination, amount, at, c.note, importKey, c.kind === 'reconcile' ? c.actual : null],
  )
  return key
}
