/** Real SQLite ledger commands preserve money, concurrency and restart retry identities. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import Expense from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { BillPreviewRequest, ExpenseCommand, ExpenseCommandId, TransactionInput } from '../src/types.ts'

const key = (): ExpenseCommandId => brandString<ExpenseCommandId>(randomUUID())
const transaction: TransactionInput = {
  type: 'expense',
  amount: 12.3,
  currency: 'CNY',
  description: 'Lunch',
  category: 'dining',
  transactionDateTime: '2026-10-01T04:00:00.000Z',
}

async function fixture(test: TestContext, path?: string) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-expense-'))
  const ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const config: Config = {
    databasePath: path ?? join(root, 'expense.sqlite'),
    maxImportFileBytes: 20 * 1024 * 1024,
    maxImportRows: 20000,
    maxImportRecordSize: 1024 * 1024,
    maxPreviews: 5,
    previewTtlMs: 30 * 60 * 1000,
    maxCurrencyAssignmentRecords: 10000,
    statementIntervalMs: 3600000,
    statementDebounceMs: 50,
    notificationRetryDelayMs: 1000,
  }
  const fiber = await ctx.plugin(Expense, config)
  return { service: ctx.trueNorthExpense, fiber, path: config.databasePath }
}

const HEADER = '交易时间,交易类型,交易对方,商品说明,收/支,金额(元),当前状态,交易订单号'
const billRow = (id: string, kind = '餐饮', status = '交易成功'): string =>
  `2026-10-01 12:00:00,${kind},商家,午餐,支出,12.30,${status},${id}`
const bill = (rows: string[]): BillPreviewRequest => ({
  source: 'alipay',
  fileName: 'statement.csv',
  data: Buffer.from([HEADER, ...rows].join('\n')).toString('base64'),
})

it('pages named resources with literal search and excludes deleted transactions', async (test) => {
  const { service } = await fixture(test)
  for (const [description, transactionDateTime] of [
    ['Newest 10% receipt', '2026-10-03T04:00:00.000Z'],
    ['Second receipt', '2026-10-02T04:00:00.000Z'],
    ['Old receipt', '2026-10-01T04:00:00.000Z'],
  ] as const) {
    expect(
      await service.execute(
        { kind: 'createTransaction', input: { ...transaction, description, transactionDateTime } },
        key(),
      ),
    ).toMatchObject({ status: 'applied' })
  }
  const first = await service.searchTransactions('', 0, 2)
  expect(first.items.map(value => value.description)).toEqual(['Newest 10% receipt', 'Second receipt'])
  expect(first.nextOffset).toBe(2)
  expect((await service.searchTransactions('', first.nextOffset!, 2)).items.map(value => value.description)).toEqual([
    'Old receipt',
  ])
  expect((await service.searchTransactions('%', 0, 2)).items.map(value => value.description)).toEqual([
    'Newest 10% receipt',
  ])
  expect((await service.searchTransactions('cny', 0, 2)).items).toHaveLength(2)
  expect(await service.searchTransactions('absent', 0, 2)).toEqual({ items: [], nextOffset: null })
  const row = first.items[0]!
  expect(await service.transaction(row.id)).toEqual(row)
  expect(
    await service.execute({ kind: 'deleteTransaction', id: row.id, expectedRevision: row.revision }, key()),
  ).toMatchObject({ status: 'applied' })
  expect(await service.transaction(row.id)).toBeNull()
  expect(await service.searchTransactions('%', 0, 2)).toEqual({ items: [], nextOffset: null })
})

it('keeps currencies separate and computes budget spending within China calendar dates', async (test) => {
  const { service } = await fixture(test)
  for (const input of [
    transaction,
    { ...transaction, amount: 0.1 },
    { ...transaction, amount: 0.2 },
    { ...transaction, amount: 9, currency: 'USD' },
    { ...transaction, amount: 5, currency: null, type: 'income' as const, category: 'other_income' },
    { ...transaction, amount: 100, transactionDateTime: '2026-09-30T15:59:59.000Z' },
  ]) {
    expect(await service.execute({ kind: 'createTransaction', input }, key())).toMatchObject({ status: 'applied' })
  }
  await service.execute(
    {
      kind: 'createBudget',
      input: {
        category: 'dining',
        amount: 100,
        currency: 'CNY',
        period: 'monthly',
        startDate: '2026-10-01',
        endDate: '2026-10-01',
      },
    },
    key(),
  )
  const snapshot = await service.snapshot({})
  expect(snapshot.budgets[0]?.spent).toBe(12.6)
  expect(snapshot.totals).toEqual([
    { currency: null, income: 5, expense: 0, net: 5 },
    { currency: 'CNY', income: 0, expense: 112.6, net: -112.6 },
    { currency: 'USD', income: 0, expense: 9, net: -9 },
  ])
})

it('rejects imprecise amounts and stale edits without consuming their retry key', async (test) => {
  const { service } = await fixture(test)
  const retry = key()
  expect(await service.execute({ kind: 'createTransaction', input: { ...transaction, amount: 0.001 } }, retry)).toEqual(
    { status: 'rejected', code: 'invalidAmount' },
  )
  expect(await service.execute({ kind: 'createTransaction', input: transaction }, retry)).toMatchObject({
    status: 'applied',
  })
  const row = (await service.snapshot({})).transactions[0]!
  const update = key()
  expect(
    await service.execute({ kind: 'updateTransaction', id: row.id, expectedRevision: 0, input: { amount: 20 } }, update),
  ).toEqual({ status: 'conflict', expectedRevision: 0, actualRevision: 1 })
  expect(
    await service.execute({ kind: 'updateTransaction', id: row.id, expectedRevision: 1, input: { amount: 20 } }, update),
  ).toMatchObject({ status: 'applied', resource: { revision: 2 } })
  expect(
    await service.execute({ kind: 'createTransaction', input: { ...transaction, currency: 'JPY', amount: 1.2 } }, key()),
  ).toEqual({ status: 'rejected', code: 'invalidAmount' })
  expect((await service.snapshot({})).transactions).toHaveLength(1)
})

it('serializes rapid identical submissions and replays the receipt after reopening SQLite', async (test) => {
  const first = await fixture(test)
  const id = key()
  const command = { kind: 'createTransaction', input: transaction } as const
  const results = await Promise.all([first.service.execute(command, id), first.service.execute(command, id)])
  expect(results.map(row => row.status)).toEqual(['applied', 'noop'])
  await first.fiber.dispose()
  const second = await fixture(test, first.path)
  expect(await second.service.execute(command, id)).toEqual({ ...results[0], status: 'noop' })
  expect(await second.service.execute({ ...command, input: { ...transaction, amount: 13 } }, id)).toEqual({
    status: 'rejected',
    code: 'idempotencyCollision',
  })
  expect((await second.service.snapshot({})).transactions).toHaveLength(1)
  await expect(first.service.snapshot({})).rejects.toMatchObject({ code: 'expense/closed' })
})

it('assigns currencies atomically and retains exact reviewed versions', async (test) => {
  const { service } = await fixture(test)
  await service.execute({ kind: 'createTransaction', input: { ...transaction, currency: null, amount: 1 } }, key())
  await service.execute({ kind: 'createTransaction', input: { ...transaction, currency: null, amount: 1.2 } }, key())
  const before = await service.snapshot({})
  const records = before.transactions.map(row => ({ id: row.id, expectedRevision: row.revision }))
  const id = key()
  expect(
    await service.execute({ kind: 'assignCurrency', input: { kind: 'transaction', records, currency: 'JPY' } }, id),
  ).toEqual({ status: 'rejected', code: 'invalidAmount' })
  expect((await service.snapshot({})).transactions).toEqual(before.transactions)
  expect(
    await service.execute({ kind: 'assignCurrency', input: { kind: 'transaction', records, currency: 'USD' } }, id),
  ).toMatchObject({ status: 'applied', output: { affected: 2 } })
  expect(
    await service.execute({ kind: 'assignCurrency', input: { kind: 'transaction', records, currency: 'CNY' } }, key()),
  ).toMatchObject({ status: 'conflict', expectedRevision: 1, actualRevision: 2 })
  expect((await service.snapshot({})).transactions.every(row => row.currency === 'USD')).toBe(true)
})

it('previews without writes, deduplicates concurrent imports, and retains deleted import identities', async (test) => {
  const { service } = await fixture(test)
  const a = await service.previewBill(bill([billRow('first'), billRow('first')]))
  const b = await service.previewBill(bill([billRow('first'), billRow('second')]))
  expect(a.rows.map(row => row.state)).toEqual(['ready', 'duplicate'])
  expect((await service.snapshot({})).transactions).toHaveLength(0)
  const [first, second] = await Promise.all([
    service.execute(
      { kind: 'importBill', input: { previewId: a.previewId, selectedRowIds: [a.rows[0]!.rowId] } },
      key(),
    ),
    service.execute(
      { kind: 'importBill', input: { previewId: b.previewId, selectedRowIds: b.rows.map(row => row.rowId) } },
      key(),
    ),
  ])
  expect(first).toMatchObject({ status: 'applied', output: { imported: 1, skipped: 1 } })
  expect(second).toMatchObject({ status: 'applied', output: { imported: 1, skipped: 1 } })
  const row = (await service.snapshot({})).transactions[0]!
  await service.execute({ kind: 'deleteTransaction', id: row.id, expectedRevision: row.revision }, key())
  const after = await service.previewBill(bill([billRow('first'), billRow('second')]))
  expect(after.rows.every(row => row.state === 'duplicate')).toBe(true)
  expect((await service.snapshot({})).transactions).toHaveLength(1)
})

it('requires explicit review of refunds and never trusts changed preview amounts', async (test) => {
  const { service } = await fixture(test)
  const preview = await service.previewBill(bill([billRow('refund', '退款')]))
  preview.rows[0]!.transaction.amount = 999
  const input = { previewId: preview.previewId, selectedRowIds: [preview.rows[0]!.rowId] }
  const id = key()
  expect(await service.execute({ kind: 'importBill', input }, id)).toEqual({
    status: 'rejected',
    code: 'reviewRequired',
  })
  expect(
    await service.execute(
      {
        kind: 'importBill',
        input: { ...input, overrides: { [preview.rows[0]!.rowId]: { type: 'income', category: 'other_income' } } },
      },
      id,
    ),
  ).toMatchObject({ status: 'applied', output: { imported: 1 } })
  expect((await service.snapshot({})).transactions[0]).toMatchObject({
    amount: 12.3,
    type: 'income',
    category: 'other_income',
    source: 'alipay',
    transactionDateTime: '2026-10-01T04:00:00.000Z',
  })
})

it('replays a committed import after restart even though its ephemeral preview expired', async (test) => {
  const first = await fixture(test)
  const preview = await first.service.previewBill(bill([billRow('restart')]))
  const command = {
    kind: 'importBill',
    input: { previewId: preview.previewId, selectedRowIds: [preview.rows[0]!.rowId] },
  } satisfies ExpenseCommand
  const id = key()
  const result = await first.service.execute(command, id)
  await first.fiber.dispose()
  const second = await fixture(test, first.path)
  expect(await second.service.execute(command, id)).toEqual({ ...result, status: 'noop' })
  expect(await second.service.execute(command, key())).toEqual({ status: 'rejected', code: 'previewExpired' })
  expect((await second.service.snapshot({})).transactions).toHaveLength(1)
})

it('rejects stale budget changes and stops observers before releasing storage', async (test) => {
  const { service, fiber } = await fixture(test)
  await service.execute(
    {
      kind: 'createBudget',
      input: { category: 'dining', amount: 100, currency: 'CNY', period: 'monthly', startDate: '2026-10-01' },
    },
    key(),
  )
  const row = (await service.snapshot({})).budgets[0]!
  expect(
    await service.execute(
      { kind: 'updateBudget', id: row.id, expectedRevision: 1, input: { endDate: '2026-09-01' } },
      key(),
    ),
  ).toEqual({ status: 'rejected', code: 'invalidBudgetDates' })
  const stream = service.watch({}, new AbortController().signal)[Symbol.asyncIterator]()
  expect((await stream.next()).done).toBe(false)
  const pending = stream.next()
  await fiber.dispose()
  expect((await pending).done).toBe(true)
})

it('filters transaction totals while retaining the complete currency-matched budget window', async (test) => {
  const { service } = await fixture(test)
  for (const input of [
    { ...transaction, tags: ['food'], description: 'Lunch' },
    { ...transaction, amount: 5, tags: ['food'], description: 'Dinner', transactionDateTime: '2026-10-02T04:00:00Z' },
    { ...transaction, amount: 9, currency: 'USD', tags: ['foreign'] },
  ])
    await service.execute({ kind: 'createTransaction', input }, key())
  await service.execute(
    {
      kind: 'createBudget',
      input: { category: 'dining', amount: 100, currency: 'CNY', period: 'monthly', startDate: '2026-10-01' },
    },
    key(),
  )
  const snapshot = await service.snapshot({
    currency: 'CNY',
    from: '2026-10-01',
    to: '2026-10-01',
    categories: ['dining'],
    tags: ['food'],
    query: 'lunch',
  })
  expect(snapshot.transactions).toHaveLength(1)
  expect(snapshot.totals).toEqual([{ currency: 'CNY', income: 0, expense: 12.3, net: -12.3 }])
  expect(snapshot.budgets[0]?.spent).toBe(17.3)
  expect(snapshot.options.currencies).toEqual(['CNY', 'USD'])
  expect(snapshot.options.tags).toEqual(['food', 'foreign'])
  expect((await service.snapshot({ currency: 'USD' })).budgets).toEqual([])
  await expect(service.snapshot({ from: '2026-02-30' })).rejects.toMatchObject({ code: 'expense/filter' })
})

it('refuses noncanonical and oversized SDK file requests without retaining a preview or changing money', async (test) => {
  const { service } = await fixture(test)
  await expect(service.previewBill({ source: 'alipay', fileName: 'bill.csv', data: 'AQID\n' })).rejects.toMatchObject({
    code: 'expense/import',
    details: { reason: 'content' },
  })
  await expect(service.previewBill({ source: 'alipay', fileName: 'bill.csv', data: '' })).rejects.toMatchObject({
    code: 'expense/import',
    details: { reason: 'size' },
  })
  expect((await service.snapshot({})).transactions).toEqual([])
})

it('enforces known category types at transaction and budget executors without consuming rejected command identities', async (test) => {
  const { service } = await fixture(test)
  const id = key()
  expect(
    await service.execute({ kind: 'createTransaction', input: { ...transaction, category: 'salary' } }, id),
  ).toEqual({ status: 'rejected', code: 'categoryMismatch' })
  expect((await service.snapshot({})).transactions).toEqual([])
  expect(await service.execute({ kind: 'createTransaction', input: transaction }, id)).toMatchObject({
    status: 'applied',
  })
  const row = (await service.snapshot({})).transactions[0]!
  const update = key()
  expect(
    await service.execute(
      { kind: 'updateTransaction', id: row.id, expectedRevision: row.revision, input: { type: 'income' } },
      update,
    ),
  ).toEqual({ status: 'rejected', code: 'categoryMismatch' })
  expect((await service.snapshot({})).transactions[0]).toMatchObject({
    type: 'expense',
    category: 'dining',
    revision: row.revision,
  })
  expect(
    await service.execute(
      {
        kind: 'updateTransaction',
        id: row.id,
        expectedRevision: row.revision,
        input: { type: 'income', category: 'Freelance receipts' },
      },
      update,
    ),
  ).toMatchObject({ status: 'applied' })
  expect(
    await service.execute(
      {
        kind: 'createBudget',
        input: { category: 'salary', amount: 100, currency: 'CNY', period: 'monthly', startDate: '2026-10-01' },
      },
      key(),
    ),
  ).toEqual({ status: 'rejected', code: 'categoryMismatch' })
  expect((await service.snapshot({})).budgets).toEqual([])
})

it('retains ordered transaction facts across retries, acknowledgements and ledger restarts', async (test) => {
  const first = await fixture(test),
    create = key()
  const command = { kind: 'createTransaction', input: transaction } as const
  await first.service.execute(command, create)
  await first.service.execute(command, create)
  const row = (await first.service.snapshot({})).transactions[0]!
  await first.service.execute(
    { kind: 'updateTransaction', id: row.id, expectedRevision: 0, input: { description: 'Rejected' } },
    key(),
  )
  expect(await first.service.pendingEvents(100)).toHaveLength(1)
  await first.service.execute(
    { kind: 'updateTransaction', id: row.id, expectedRevision: 1, input: { description: 'Reviewed' } },
    key(),
  )
  await first.service.execute({ kind: 'deleteTransaction', id: row.id, expectedRevision: 2 }, key())
  await first.service.execute({ kind: 'deleteTransaction', id: row.id, expectedRevision: 3 }, key())
  const events = await first.service.pendingEvents(100)
  expect(events.map(event => [event.kind, event.revision, event.title])).toEqual([
    ['transactionBooked', 1, 'Lunch'],
    ['transactionUpdated', 2, 'Reviewed'],
    ['transactionDeleted', 3, 'Reviewed'],
  ])
  expect(new Set(events.map(event => event.id)).size).toBe(3)
  expect(await first.service.pendingEvents(1)).toEqual([events[0]])
  expect(await first.service.acknowledgeEvent(events[0]!.id)).toBe(true)
  expect(await first.service.acknowledgeEvent(events[0]!.id)).toBe(false)
  await first.fiber.dispose()
  const second = await fixture(test, first.path)
  expect(await second.service.pendingEvents(100)).toEqual(events.slice(1))
  expect(await second.service.execute(command, create)).toMatchObject({ status: 'noop' })
  expect(await second.service.pendingEvents(100)).toEqual(events.slice(1))
})

it('rolls back money and the command receipt when storing its event fails', async (test) => {
  const { service, path } = await fixture(test),
    id = key()
  const database = new DatabaseSync(path)
  try {
    database.exec(
      "CREATE TRIGGER block_expense_event BEFORE INSERT ON expense_event BEGIN SELECT RAISE(ABORT, 'Injected event failure'); END",
    )
    await expect(service.execute({ kind: 'createTransaction', input: transaction }, id)).rejects.toMatchObject({
      code: 'expense/storage',
    })
    expect((await service.snapshot({})).transactions).toEqual([])
    expect(await service.pendingEvents(100)).toEqual([])
    expect(database.prepare('SELECT count(*) AS total FROM expense_receipt').get()?.total).toBe(0)
    database.exec('DROP TRIGGER block_expense_event')
    expect(await service.execute({ kind: 'createTransaction', input: transaction }, id)).toMatchObject({
      status: 'applied',
    })
    expect(await service.pendingEvents(100)).toHaveLength(1)
  } finally {
    database.close()
  }
})

it('upgrades a generation-one ledger without rewriting money or replaying historical events', async (test) => {
  const first = await fixture(test),
    id = key(),
    command = { kind: 'createTransaction', input: transaction } as const
  const receipt = await first.service.execute(command, id),
    before = await first.service.snapshot({})
  await first.fiber.dispose()
  const database = new DatabaseSync(first.path)
  try {
    database.exec(
      'DROP TABLE expense_rules; DROP TABLE expense_facts; DROP TABLE expense_correction; DROP TABLE expense_alias; DROP TABLE expense_evidence; ALTER TABLE expense_transaction DROP COLUMN refund_of; DROP TABLE expense_move; ALTER TABLE expense_transaction DROP COLUMN fund_id; DROP TABLE expense_fund; DROP TRIGGER expense_event_immutable; DROP TABLE expense_event; PRAGMA user_version = 1',
    )
  } finally {
    database.close()
  }
  const second = await fixture(test, first.path)
  expect((await second.service.snapshot({})).transactions).toEqual(before.transactions)
  expect(await second.service.execute(command, id)).toEqual({ ...receipt, status: 'noop' })
  expect(await second.service.pendingEvents(100)).toEqual([])
  await second.service.execute({ ...command, input: { ...transaction, description: 'New record' } }, key())
  expect(await second.service.pendingEvents(100)).toMatchObject([{ kind: 'transactionBooked', title: 'New record' }])
})

it('keeps imported transaction facts atomic and excludes duplicates and rejected selections', async (test) => {
  const { service } = await fixture(test)
  const preview = await service.previewBill(bill([billRow('event-import-1'), billRow('event-import-2')]))
  const id = key(),
    command = {
      kind: 'importBill',
      input: { previewId: preview.previewId, selectedRowIds: preview.rows.map(row => row.rowId) },
    } as const
  expect(await service.execute(command, id)).toMatchObject({ status: 'applied', output: { imported: 2 } })
  expect(await service.execute(command, id)).toMatchObject({ status: 'noop' })
  const events = await service.pendingEvents(100)
  expect(events).toHaveLength(2)
  expect(new Set(events.map(event => event.transactionId)).size).toBe(2)
  const duplicate = await service.previewBill(bill([billRow('event-import-1')]))
  await service.execute(
    {
      kind: 'importBill',
      input: { previewId: duplicate.previewId, selectedRowIds: duplicate.rows.map(row => row.rowId) },
    },
    key(),
  )
  expect(await service.pendingEvents(100)).toEqual(events)
})

it('refuses invalid persisted events and prevents ordinary modification of pending facts', async (test) => {
  const { service, path } = await fixture(test)
  await service.execute({ kind: 'createTransaction', input: transaction }, key())
  const database = new DatabaseSync(path)
  try {
    expect(() => {
      database.exec("UPDATE expense_event SET title = 'Rewritten'")
    }).toThrow('Expense events are immutable')
    database.exec("DROP TRIGGER expense_event_immutable; UPDATE expense_event SET occurred_at = 'invalid'")
    await expect(service.pendingEvents(100)).rejects.toMatchObject({ code: 'expense/storage' })
    expect(database.prepare('SELECT count(*) AS total FROM expense_event').get()?.total).toBe(1)
    expect((await service.snapshot({})).transactions).toHaveLength(1)
  } finally {
    database.close()
  }
})

it('refuses a future ledger generation without rewriting its data', async (test) => {
  const first = await fixture(test)
  await first.service.execute({ kind: 'createTransaction', input: transaction }, key())
  await first.fiber.dispose()
  const database = new DatabaseSync(first.path)
  try {
    database.exec('PRAGMA user_version = 8')
  } finally {
    database.close()
  }
  await expect(fixture(test, first.path)).rejects.toMatchObject({ code: 'expense/schema-version' })
  const preserved = new DatabaseSync(first.path, { readOnly: true })
  try {
    expect(preserved.prepare('PRAGMA user_version').get()?.user_version).toBe(8)
    expect(preserved.prepare('SELECT count(*) AS total FROM expense_transaction').get()?.total).toBe(1)
    expect(preserved.prepare('SELECT count(*) AS total FROM expense_event').get()?.total).toBe(1)
  } finally {
    preserved.close()
  }
})

it('keeps opening balances independent of filters, old imports and reversible internal moves', async (test) => {
  const { service, path, fiber } = await fixture(test)
  const details = {
    name: 'Card',
    kind: 'bank' as const,
    method: 'card',
    position: 0,
    institution: '',
    maturity: '',
    note: '',
  }
  for (const [name, currency, opening] of [
    ['Card', 'CNY', 100],
    ['Wallet', 'CNY', 10],
    ['Cash', 'USD', 5],
  ] as const) {
    expect(
      await service.execute(
        { kind: 'openFund', details: { ...details, name }, currency, opening, since: '2024-01-01T00:00:00Z' },
        key(),
      ),
    ).toMatchObject({ status: 'applied' })
  }
  const book = async () => (await service.snapshot({ query: 'nothing matches' })).assets!
  const account = async (name: string) => (await book()).funds.find(f => f.name === name)!
  const origin = (await account('Card')).id
  const destination = (await account('Wallet')).id
  const move = {
    kind: 'transfer',
    origin,
    destination,
    amount: 20,
    at: '2024-03-01T00:00:00Z',
    note: 'top up',
  } as const
  const id = key()
  const receipt = await service.execute(move, id)
  expect(receipt.status).toBe('applied')
  expect(await service.execute(move, id)).toEqual({ ...receipt, status: 'noop' })
  expect((await account('Card')).balance).toBe(80)
  expect((await account('Wallet')).balance).toBe(30)
  expect((await service.snapshot({})).totals).toEqual([])
  expect(await service.execute({ ...move, destination: (await account('Cash')).id }, key())).toMatchObject({
    status: 'rejected',
  })
  expect(await service.execute({ kind: 'undoMove', id }, key())).toMatchObject({ status: 'applied' })
  expect((await account('Card')).balance).toBe(100)
  const preview = await service.previewBill(
    bill([billRow('before').replace('2026', '2023'), billRow('after').replace('2026', '2024')]),
  )
  await service.execute(
    {
      kind: 'importBill',
      input: {
        previewId: preview.previewId,
        selectedRowIds: preview.rows.map(r => r.rowId),
        overrides: Object.fromEntries(preview.rows.map(r => [r.rowId, { accountId: origin }])),
      },
    },
    key(),
  )
  expect((await account('Card')).balance).toBe(87.7)
  expect(
    await service.execute({ kind: 'reconcile', id: origin, actual: 80, expectedBalance: 87.7, note: 'count' }, key()),
  ).toMatchObject({ status: 'applied' })
  expect((await book()).totals).toEqual(
    expect.arrayContaining([
      { currency: 'CNY', balance: 90 },
      { currency: 'USD', balance: 5 },
    ]),
  )
  expect((await service.snapshot({ accountId: origin })).totals[0]?.expense).toBe(24.6)
  await fiber.dispose()
  const reopened = await fixture(test, path)
  expect((await reopened.service.snapshot({})).assets?.funds.find(f => f.id === origin)?.balance).toBe(80)
})

it('matches reviewed transfer endpoints without recording income or spending twice', async (test) => {
  const { service } = await fixture(test)
  for (const name of ['A', 'B']) {
    await service.execute(
      {
        kind: 'openFund',
        currency: 'CNY',
        opening: 50,
        since: '2020-01-01T00:00:00Z',
        details: { name, institution: '', kind: 'wallet', note: '', maturity: '', method: name, position: 0 },
      },
      key(),
    )
  }
  const [from, to] = (await service.snapshot({})).assets!.funds
  const input = bill([billRow('move', '转账').replace('2026', '2024')])
  const preview = await service.previewBill(input)
  const row = preview.rows[0]!
  const selected = { previewId: preview.previewId, selectedRowIds: [row.rowId] }
  expect(
    await service.execute(
      {
        kind: 'importBill',
        input: { ...selected, overrides: { [row.rowId]: { accountId: from!.id, destination: from!.id } } },
      },
      key(),
    ),
  ).toMatchObject({ status: 'rejected' })
  expect(
    await service.execute(
      {
        kind: 'importBill',
        input: { ...selected, overrides: { [row.rowId]: { accountId: from!.id, destination: to!.id } } },
      },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  expect((await service.previewBill(input)).rows[0]?.state).toBe('duplicate')
  const data = await service.snapshot({})
  expect(data.assets?.funds.map(f => f.balance)).toEqual([37.7, 62.3])
  expect(data.transactions).toEqual([])
  expect(data.assets?.totals).toEqual([{ currency: 'CNY', balance: 100 }])
})

it('assigns an existing transaction and reverses its balance on deletion', async (test) => {
  const { service } = await fixture(test)
  await service.execute(
    {
      kind: 'openFund',
      currency: 'CNY',
      opening: 50,
      since: '2020-01-01T00:00:00Z',
      details: { name: 'Food', institution: '', kind: 'cash', note: '', maturity: '', method: '', position: 0 },
    },
    key(),
  )
  await service.execute(
    { kind: 'createTransaction', input: { ...transaction, transactionDateTime: '2024-05-03T12:00:00Z' } },
    key(),
  )
  const snapshot = await service.snapshot({})
  const accountId = snapshot.assets!.funds[0]!.id
  const id = snapshot.transactions[0]!.id
  const assign = { kind: 'assignFund', accountId, records: [{ id, expectedRevision: 1 }] } as const
  expect(await service.execute({ ...assign, records: [...assign.records] }, key())).toMatchObject({ status: 'applied' })
  expect(await service.execute({ ...assign, records: [...assign.records] }, key())).toMatchObject({
    status: 'conflict',
  })
  expect((await service.snapshot({ accountId })).assets?.funds[0]?.balance).toBe(37.7)
  expect(
    await service.execute({ kind: 'updateTransaction', id, expectedRevision: 2, input: { amount: 5 } }, key()),
  ).toMatchObject({ status: 'applied' })
  expect((await service.snapshot({})).assets?.funds[0]?.balance).toBe(45)
  await service.execute({ kind: 'deleteTransaction', id, expectedRevision: 3 }, key())
  expect((await service.snapshot({})).assets?.funds[0]?.balance).toBe(50)
})

const paymentFile = (id: string): BillPreviewRequest => ({
  source: 'alipay',
  fileName: 'wallet.csv',
  data: Buffer.from(
    [
      HEADER + ',收/付款方式',
      '2024-12-31 19:28:58,投资理财,余额宝,余额宝-单次转入,不计收支,"10,000.00",交易成功,' +
        id +
        ',浦发银行储蓄卡(4687)',
    ].join('\n'),
  ).toString('base64'),
})

it('previews one internal transfer, creates only approved pending accounts and remembers both sides', async (test) => {
  const { service } = await fixture(test)
  const preview = await service.previewBill(paymentFile('savings'))
  const row = preview.rows[0]!
  expect(row).toMatchObject({
    state: 'ready',
    accountId: preview.proposed![0]!.id,
    destination: preview.proposed![1]!.id,
  })
  expect((await service.snapshot({})).assets?.funds).toEqual([])
  const input = { previewId: preview.previewId, selectedRowIds: [row.rowId] }
  expect(await service.execute({ kind: 'importBill', input }, key())).toMatchObject({ code: 'reviewRequired' })
  expect(
    await service.execute(
      { kind: 'importBill', input: { ...input, createFunds: preview.proposed!.map(f => f.id) } },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  const data = await service.snapshot({})
  expect(data.totals).toEqual([])
  expect(data.assets?.totals).toEqual([])
  expect(data.assets?.moves).toHaveLength(1)
  expect(data.assets?.funds.every(f => f.pending)).toBe(true)
  expect(await service.pendingEvents(10)).toHaveLength(0)
  expect((await service.previewBill(paymentFile('savings'))).rows[0]?.state).toBe('duplicate')
  const next = await service.previewBill(paymentFile('other'))
  expect(next.proposed).toEqual([])
  expect(next.rows[0]).toMatchObject({ accountId: row.accountId, destination: row.destination, similar: true })
  expect(
    await service.execute(
      {
        kind: 'importBill',
        input: { previewId: next.previewId, selectedRowIds: [row.rowId], overrides: { [row.rowId]: { link: true } } },
      },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  expect((await service.snapshot({})).assets?.moves).toHaveLength(1)
  expect((await service.previewBill(paymentFile('other'))).rows[0]?.state).toBe('duplicate')
  await service.execute({ kind: 'reconcile', id: row.accountId!, expectedBalance: 0, actual: 120, note: '' }, key())
  expect((await service.snapshot({})).assets?.totals).toEqual([{ currency: 'CNY', balance: 120 }])
})

it('corrects a misclassified import only after explicit review and restores it by batch without releasing its identity', async (test) => {
  const { service } = await fixture(test)
  const file = paymentFile('old')
  const first = await service.previewBill(file)
  const row = first.rows[0]!
  expect(
    await service.execute(
      {
        kind: 'importBill',
        input: {
          previewId: first.previewId,
          selectedRowIds: [row.rowId],
          overrides: { [row.rowId]: { regular: true, accountId: null, type: 'expense', category: 'other_expense' } },
        },
      },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  const scan = await service.previewBill({ ...file, history: 'scan', data: '' })
  expect(scan.rows[0]?.previous?.amount).toBe(10000)
  const preview = await service.previewBill({ ...file, history: 'file' })
  const id = key()
  const input = {
    previewId: preview.previewId,
    selectedRowIds: [row.rowId],
    createFunds: preview.proposed!.map(f => f.id),
  }
  expect(await service.execute({ kind: 'importBill', input }, key())).toMatchObject({ code: 'reviewRequired' })
  expect(await service.execute({ kind: 'importBill', input: { ...input, corrections: true } }, id)).toMatchObject({
    status: 'applied',
  })
  expect((await service.snapshot({})).totals).toEqual([])
  expect((await service.snapshot({})).assets?.corrections).toMatchObject([{ id, count: 1 }])
  expect(await service.execute({ kind: 'undoCorrections', id }, key())).toMatchObject({ status: 'applied' })
  const restored = await service.snapshot({})
  expect(restored.totals[0]?.expense).toBe(10000)
  expect(restored.assets?.moves).toHaveLength(0)
  expect(restored.transactions[0]?.id).toBe(scan.rows[0]?.previous?.id)
  expect((await service.previewBill(file)).rows[0]?.state).toBe('duplicate')
})

it('anchors reconciled balances across backfills and blocks overdrafts and archived reversals', async (test) => {
  const { service } = await fixture(test)
  for (const name of ['A', 'B'])
    await service.execute(
      {
        kind: 'openFund',
        details: { name, method: '', position: 0, kind: 'bank', institution: '', note: '', maturity: '' },
        currency: 'CNY',
        opening: 90,
        since: '2020-01-01T00:00:00Z',
      },
      key(),
    )
  const accounts = async () => (await service.snapshot({})).assets!.funds
  const [a, b] = await accounts()
  const id = a!.id
  const transfer = {
    kind: 'transfer',
    origin: id,
    destination: b!.id,
    amount: 500,
    at: '2024-01-01T00:00:00Z',
    note: '',
  } as const
  expect(await service.execute(transfer, key())).toMatchObject({ code: 'insufficientFunds' })
  expect(
    await service.execute({ kind: 'reconcile', id, expectedBalance: 90, actual: 90, note: '' }, key()),
  ).toMatchObject({ status: 'applied' })
  expect(
    await service.execute({ kind: 'reconcile', id, expectedBalance: 90, actual: 80, note: '' }, key()),
  ).toMatchObject({ status: 'applied' })
  await service.execute({ kind: 'createTransaction', input: { ...transaction, accountId: id, amount: 10 } }, key())
  expect((await accounts())[0]?.balance).toBe(80)
  const movement = key()
  expect(await service.execute({ ...transfer, origin: b!.id, destination: id, amount: 90 }, movement)).toMatchObject({
    status: 'applied',
  })
  expect(
    await service.execute({ kind: 'editFund', id: b!.id, revision: 1, details: b!, archived: true }, key()),
  ).toMatchObject({ status: 'applied' })
  expect(await service.execute({ kind: 'undoMove', id: movement }, key())).toMatchObject({ code: 'archivedFund' })
})

it('nets a linked refund against its expense without creating income', async (test) => {
  const { service } = await fixture(test)
  const data = Buffer.from(
    [
      HEADER + ',原交易号',
      billRow('purchase') + ',',
      '2026-10-02 12:00:00,退款,商家,退款,收入,5.00,退款成功,return,purchase',
    ].join('\n'),
  ).toString('base64')
  const p = await service.previewBill({ ...bill([]), data })
  expect(p.rows[1]).toMatchObject({ state: 'ready', refundOf: 'alipay:purchase' })
  expect(
    await service.execute(
      { kind: 'importBill', input: { previewId: p.previewId, selectedRowIds: p.rows.map(r => r.rowId) } },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  expect((await service.snapshot({})).totals).toEqual([{ currency: 'CNY', income: 0, expense: 7.3, net: -7.3 }])
})

it('upgrades a generation-three account without changing its opening balance or retry receipt', async (test) => {
  const first = await fixture(test)
  const id = key()
  const command = {
    kind: 'openFund',
    details: { name: 'Card', kind: 'bank', method: 'card', position: 0, institution: '', maturity: '', note: '' },
    currency: 'CNY',
    opening: 100,
    since: '2024-01-01T00:00:00Z',
  } as const
  const receipt = await first.service.execute(command, id)
  expect(receipt.status).toBe('applied')
  await first.fiber.dispose()
  const database = new DatabaseSync(first.path)
  try {
    database.exec(`DROP TABLE expense_rules; DROP TABLE expense_facts; DROP TABLE expense_correction;
      DROP TABLE expense_alias;
      DROP TABLE expense_evidence;
      ALTER TABLE expense_transaction DROP COLUMN refund_of;
      ALTER TABLE expense_move DROP COLUMN actual;
      ALTER TABLE expense_move DROP COLUMN correction;
      ALTER TABLE expense_fund DROP COLUMN investment; ALTER TABLE expense_fund DROP COLUMN credit; ALTER TABLE expense_fund DROP COLUMN pending;
      UPDATE true_north_domain_meta SET version=3 WHERE domain='expense';
      PRAGMA user_version=3`)
  } finally {
    database.close()
  }
  const second = await fixture(test, first.path)
  expect(await second.service.execute(command, id)).toEqual({ ...receipt, status: 'noop' })
  expect((await second.service.snapshot({})).assets?.funds).toMatchObject([{ name: 'Card', balance: 100 }])
})

const statement = {
  source: 'alipay',
  fileName: 'savings.csv',
  data: Buffer.from(
    [
      HEADER + ',收/付款方式',
      '2024-12-31 02:40:14,投资理财,多基金_广发,余额宝-2024.12.30-收益发放,不计收支,0.84,已到账,yield,余额宝',
      '2024-12-30 09:27:20,交通出行,杭州市民卡,杭州公共交通一码通充值,支出,100,交易成功,transit,余额宝',
      '2024-12-29 09:27:20,充值,校园,校园卡充值,支出,20,支付成功,school,余额宝',
      '2024-12-28 09:27:20,充值,星巴克,会员卡充值,支出,50,交易成功,store,余额宝',
      '2024-12-26 09:27:20,消费,地铁,乘车,支出,2,交易成功,ride,市民卡',
    ].join('\n'),
  ).toString('base64'),
} satisfies BillPreviewRequest

it('recognizes neutral savings yield and prepaid expenses without opening card balances', async (test) => {
  const { service } = await fixture(test)
  const preview = await service.previewBill(statement)
  expect(preview.proposed?.map(f => f.name)).toEqual(['余额宝'])
  expect(preview.rows.map(r => [r.state, r.transaction.type, r.transaction.category])).toEqual([
    ['ready', 'income', 'investment'],
    ['ready', 'expense', 'transportation'],
    ['ready', 'expense', 'education'],
    ['ready', 'expense', 'dining'],
    ['review', 'expense', 'other_expense'],
  ])
  expect(preview.rows[1]?.matched).toContain('default.transit')
  expect(preview.rows[1]?.destination).toBeUndefined()
  const selectedRowIds = preview.rows.slice(0, 4).map(r => r.rowId)
  const result = await service.execute(
    {
      kind: 'importBill',
      input: { previewId: preview.previewId, selectedRowIds, createFunds: preview.proposed!.map(f => f.id) },
    },
    key(),
  )
  expect(result.status).toBe('applied')
  const data = await service.snapshot({})
  expect(data.totals[0]).toMatchObject({ income: 0.84, expense: 170 })
  expect(data.rules?.aliases).toEqual([])
  expect(data.assets?.moves).toEqual([])
})
it('keeps trial runs read-only, rejects stale previews and reverses reviewed historical reclassification', async (test) => {
  const first = await fixture(test)
  const { service } = first
  const defaults = (await service.snapshot({})).rules!
  const base = defaults.defaults.find(r => r.id === 'default.transit')!
  const edit = { ...base, category: 'shopping', tag: 'card' }
  const trial = await service.previewBill({ ...statement, trial: edit, rule: edit.id })
  expect(trial.rows).toHaveLength(1)
  expect(trial.rows[0]?.transaction.category).toBe('shopping')
  expect(
    await service.execute(
      { kind: 'importBill', input: { previewId: trial.previewId, selectedRowIds: [trial.rows[0]!.rowId] } },
      key(),
    ),
  ).toMatchObject({ code: 'previewExpired' })
  const old = await service.previewBill(statement)
  const input = {
    previewId: old.previewId,
    selectedRowIds: [old.rows[1]!.rowId],
    createFunds: old.proposed!.map(f => f.id),
  }
  expect((await service.execute({ kind: 'importBill', input }, key())).status).toBe('applied')
  const settings = { edits: [edit], common: ['USD'], currency: 'USD', aliases: [] }
  const save = { kind: 'saveRules', expectedRevision: 0, input: settings } as const
  expect((await service.execute(save, key())).status).toBe('applied')
  expect((await service.execute(save, key())).status).toBe('conflict')
  expect(await service.execute({ kind: 'importBill', input }, key())).toMatchObject({ code: 'previewExpired' })
  await first.fiber.dispose()
  const { service: next } = await fixture(test, first.path)
  expect((await next.snapshot({})).rules?.edits).toEqual([edit])
  expect((await next.snapshot({})).transactions[0]?.category).toBe('transportation')
  const history = await next.previewBill({
    ...statement,
    data: '',
    history: 'scan',
    from: '2024-12-30',
    to: '2024-12-30',
    rule: edit.id,
  })
  expect(history.rows[0]?.transaction).toMatchObject({ category: 'shopping', currency: 'CNY' })
  const batch = key()
  expect(
    (
      await next.execute(
        {
          kind: 'importBill',
          input: { previewId: history.previewId, selectedRowIds: [history.rows[0]!.rowId], corrections: true },
        },
        batch,
      )
    ).status,
  ).toBe('applied')
  expect((await next.snapshot({})).transactions[0]).toMatchObject({ category: 'shopping', tags: ['alipay', 'card'] })
  expect((await next.execute({ kind: 'undoCorrections', id: batch }, key())).status).toBe('applied')
  expect((await next.snapshot({})).transactions[0]).toMatchObject({ category: 'transportation', tags: ['alipay'] })
})
it('keeps conflicting decisions unselected and protects ignored and unsuccessful records', async (test) => {
  const { service } = await fixture(test)
  const rules = (await service.snapshot({})).rules!
  const base = rules.defaults.find(r => r.id === 'default.transit')!
  const second = { ...base, id: brandString<typeof base.id>('second'), category: 'shopping' }
  expect((await service.previewBill({ ...statement, temporary: second })).rows[1]?.reason).toBe('ruleConflict')
  const ignore = { ...second, priority: 150, action: 'ignore' } as const
  const preview = await service.previewBill({ ...statement, temporary: ignore })
  expect(preview.rows[1]?.ignored).toBe(true)
  expect(
    await service.execute(
      { kind: 'importBill', input: { previewId: preview.previewId, selectedRowIds: [preview.rows[1]!.rowId] } },
      key(),
    ),
  ).toMatchObject({ code: 'invalidImportRow' })
  expect((await service.previewBill(statement)).rows[1]?.state).toBe('ready')
  expect(
    (
      await service.previewBill({
        ...bill([billRow('closed', '餐饮', '交易关闭')]),
        temporary: { ...second, any: true, conditions: [{ field: 'amount', op: 'between', value: '1|20' }] },
      })
    ).rows[0]?.state,
  ).toBe('invalid')
})

it('retains v4 aliases, supports merchant transfer overrides and does not learn a one-off account change', async (test) => {
  const first = await fixture(test)
  for (const name of ['Wallet', 'Coffee']) {
    expect(
      (
        await first.service.execute(
          {
            kind: 'openFund',
            details: { name, kind: 'wallet', institution: '', method: '', position: 0, maturity: '', note: '' },
            currency: 'CNY',
            opening: 100,
            since: '2024-01-01T00:00:00Z',
          },
          key(),
        )
      ).status,
    ).toBe('applied')
  }
  const data = await first.service.snapshot({})
  const wallet = data.assets!.funds.find(f => f.name === 'Wallet')!.id
  const coffee = data.assets!.funds.find(f => f.name === 'Coffee')!.id
  await first.fiber.dispose()
  const db = new DatabaseSync(first.path)
  try {
    db.exec(
      "DROP TABLE expense_rules; DROP TABLE expense_facts; ALTER TABLE expense_fund DROP COLUMN investment; ALTER TABLE expense_fund DROP COLUMN credit; ALTER TABLE expense_correction DROP COLUMN prior; UPDATE true_north_domain_meta SET version=4 WHERE domain='expense'; PRAGMA user_version=4",
    )
    db.prepare('INSERT INTO expense_alias VALUES(?,?,?)').run('CNY', '余额宝', wallet)
  } finally {
    db.close()
  }
  const { service } = await fixture(test, first.path)
  const previous = await service.snapshot({})
  expect(previous.assets!.totals).toEqual(data.assets!.totals)
  const config = previous.rules!
  expect(config.aliases).toEqual([{ label: '余额宝', currency: 'CNY', fund: wallet }])
  const merchant = config.defaults.find(r => r.id === 'default.merchant')!
  const rule = { ...merchant, action: 'transfer' as const, target: coffee }
  const input = { edits: [rule], currency: 'CNY', common: ['CNY'], aliases: config.aliases }
  expect((await service.execute({ kind: 'saveRules', input, expectedRevision: 0 }, key())).status).toBe('applied')
  const rows = await service.previewBill(statement)
  const topup = rows.rows[3]!
  expect(topup).toMatchObject({ state: 'ready', destination: coffee, accountId: wallet })
  const ride = rows.rows[1]!
  expect(
    (
      await service.execute(
        {
          kind: 'importBill',
          input: {
            previewId: rows.previewId,
            selectedRowIds: [topup.rowId, ride.rowId],
            overrides: { [ride.rowId]: { accountId: coffee } },
          },
        },
        key(),
      )
    ).status,
  ).toBe('applied')
  const result = await service.snapshot({})
  expect(result.rules!.aliases).toEqual(config.aliases)
  expect(result.totals[0]?.expense).toBe(100)
  expect(result.assets?.moves).toHaveLength(1)
  expect(result.assets?.totals[0]?.balance).toBe(100)
  const invalid = { ...input, aliases: [...config.aliases, ...config.aliases] }
  expect(await service.execute({ kind: 'saveRules', input: invalid, expectedRevision: 1 }, key())).toMatchObject({
    status: 'rejected',
  })
  expect((await service.snapshot({})).rules).toEqual(result.rules)
})

const illustratedBill = (lines: string[]): BillPreviewRequest => ({
  ...bill([]),
  data: Buffer.from([HEADER + ',收/付款方式,原交易号', ...lines].join('\n')).toString('base64'),
})
const sweep = '2024-12-28 01:18:09,投资理财,余额宝,余额宝-自动转入,不计收支,88,交易成功,sweep,账户余额,'
const payout = '2024-12-27 10:41:53,转账红包,钉钉红包,钉钉红包提现,收入,88,交易成功,ding,-,'
const purchase = '2024-12-22 10:19:57,日用,上海盒马网络科技有限公司,饮用水,支出,12,交易成功,12345678901234567890,花呗,'
const refundLine =
  '2024-12-22 11:19:57,退款,上海盒马网络科技有限公司,退款-饮用水,不计收支,0.05,退款成功,12345678901234567890*REFUND_P1,花呗,'
it('posts the Alipay balance sweep, untracked DingTalk payout and reversed-order partial refund once', async (test) => {
  const { service } = await fixture(test)
  const request = illustratedBill([sweep, payout, refundLine, purchase])
  const p = await service.previewBill(request)
  expect(p.rows.every(r => r.state === 'ready' && !r.similar)).toBe(true)
  expect(p.proposed?.map(f => f.name)).toEqual(['支付宝余额', '余额宝', '花呗'])
  expect(p.rows[0]).toMatchObject({ accountId: p.proposed![0]!.id, destination: p.proposed![1]!.id })
  expect(p.rows[1]).toMatchObject({
    accountId: p.proposed![0]!.id,
    transaction: { type: 'income', category: 'other_income' },
  })
  expect(p.rows[2]).toMatchObject({ refundOf: 'alipay:12345678901234567890', transaction: { category: 'groceries' } })
  const command = {
    kind: 'importBill',
    input: {
      previewId: p.previewId,
      selectedRowIds: p.rows.map(r => r.rowId),
      createFunds: p.proposed!.map(f => f.id),
    },
  } as const
  expect((await service.execute(command, key())).status).toBe('applied')
  const snapshot = await service.snapshot({})
  expect(snapshot.assets?.moves).toHaveLength(1)
  expect(snapshot.totals).toEqual([{ currency: 'CNY', income: 88, expense: 11.95, net: 76.05 }])
  expect((await service.previewBill(request)).rows.every(r => r.state === 'duplicate')).toBe(true)
  const more = await service.previewBill(
    illustratedBill([refundLine.replace('P1', 'P2'), refundLine.replace('P1', 'P3').replace('0.05', '11.95')]),
  )
  expect(more.rows.map(r => r.reason)).toEqual(['', 'refundLimit'])
})
it('requires an unambiguous merchant, order ID, timestamp and available refund amount', async (test) => {
  const { service } = await fixture(test)
  const p = await service.previewBill(
    illustratedBill([
      purchase,
      refundLine + '987',
      refundLine.replace('P1', 'P2').replace('上海', '杭州'),
      refundLine.replace('P1', 'P3').replace('11:19', '09:19'),
      refundLine.replace('P1', 'P4').replace('0.05', '13'),
      refundLine.replace('P1', 'P5').replace('退款成功', '退款中'),
    ]),
  )
  expect(p.rows.map(r => r.reason)).toEqual([
    '',
    'refundMismatch',
    'refundMerchant',
    'unlinkedRefund',
    'refundLimit',
    'unsuccessful',
  ])
  const notFound = await service.previewBill(illustratedBill([refundLine]))
  expect(notFound.rows[0]).toMatchObject({ state: 'review', reason: 'unlinkedRefund' })
})
it('uses an explicit method alias and treats a managed red packet wallet as the transfer origin', async (test) => {
  const { service } = await fixture(test)
  for (const name of ['钉钉余额', 'My wallet']) {
    await service.execute(
      {
        kind: 'openFund',
        details: { name, kind: 'wallet', institution: '', method: '', position: 0, maturity: '', note: '' },
        currency: 'CNY',
        opening: 200,
        since: '2024-01-01T00:00:00Z',
      },
      key(),
    )
  }
  const data = await service.snapshot({})
  const origin = data.assets!.funds.find(f => f.name === '钉钉余额')!.id
  const wallet = data.assets!.funds.find(f => f.name === 'My wallet')!.id
  const aliases = ['账户余额', '支付宝余额', '个人活期'].map(label => ({ label, currency: 'CNY', fund: wallet }))
  const settings = { aliases, edits: [], currency: 'CNY', common: ['CNY'] }
  expect((await service.execute({ kind: 'saveRules', expectedRevision: 0, input: settings }, key())).status).toBe(
    'applied',
  )
  const p = await service.previewBill(
    illustratedBill([sweep, payout, sweep.replace('账户余额', '个人活期').replace('sweep', 'custom')]),
  )
  expect(p.rows[0]).toMatchObject({ state: 'ready', accountId: wallet })
  expect(p.rows[1]).toMatchObject({ state: 'ready', accountId: origin, destination: wallet })
  expect(p.rows[2]).toMatchObject({ state: 'ready', accountId: wallet })
  expect(p.proposed?.map(f => f.name)).toEqual(['余额宝'])
  expect(
    (
      await service.execute(
        { kind: 'importBill', input: { previewId: p.previewId, selectedRowIds: [p.rows[1]!.rowId] } },
        key(),
      )
    ).status,
  ).toBe('applied')
  const after = await service.snapshot({})
  expect(after.totals).toEqual([])
  expect(after.assets?.funds.find(f => f.id === origin)?.balance).toBe(112)
  expect(after.assets?.funds.find(f => f.id === wallet)?.balance).toBe(288)
})
it('limits status exceptions to the configured rule and still flags prior income and failed payments', async (test) => {
  const { service } = await fixture(test)
  const rule = (await service.snapshot({})).rules!.defaults.find(r => r.id === 'default.dingWithdrawal')!
  const unusual = illustratedBill([
    payout.replace('交易成功', '余额已增加'),
    payout.replace('交易成功', '交易失败').replace(',ding,', ',failed,'),
  ])
  expect((await service.previewBill(unusual)).rows[0]?.reason).toBe('uncertainStatus')
  const p = await service.previewBill({ ...unusual, temporary: { ...rule, acceptedStatus: '余额已增加|交易失败' } })
  expect(p.rows.map(r => r.state)).toEqual(['ready', 'invalid'])
  const income = payout.replace('10:41', '10:00').replace('钉钉红包提现', '领取红包').replace(',ding,', ',gift,')
  const both = await service.previewBill(illustratedBill([payout, income]))
  expect(both.rows[0]).toMatchObject({ state: 'review', reason: 'priorIncome' })
})

it('matches a refund from a listed merchant alias only with identical products and keeps voucher discounts as purchases', async (test) => {
  const { service } = await fixture(test)
  const sale = purchase
    .replace('上海盒马网络科技有限公司', '杭州盒马')
    .replace('日用,', '日用百货,')
    .replace('饮用水', '饮用水（含红包卡券使用）')
  const refund = refundLine.replace('饮用水', '饮用水（含红包卡券使用）')
  const p = await service.previewBill(
    illustratedBill([
      refund,
      refund.replace('*REFUND_P1', '_M1'),
      refund.replace('*REFUND_P1', '*T1P2'),
      refund.replace('P1', 'P3').replace('饮用水', '牛奶'),
      sale,
    ]),
  )
  expect(p.rows.map(r => r.reason)).toEqual(['', '', '', 'refundProduct', ''])
  expect(p.rows.filter(r => r.refundOf)).toHaveLength(3)
  expect(p.rows[4]).toMatchObject({ state: 'ready', transaction: { type: 'expense', category: 'groceries' } })
  const rule = (await service.snapshot({})).rules!.defaults.find(r => r.id === 'default.refund')!
  const custom = { ...rule }
  delete custom.refundMerchants
  const strict = await service.previewBill({ ...illustratedBill([sale, refund]), temporary: custom })
  expect(strict.rows[1]?.reason).toBe('refundMerchant')
})
it('skips only fully offset closed purchases, with a rule opt-out and duplicate protection', async (test) => {
  const { service } = await fixture(test)
  const closed = purchase.replace('交易成功', '交易关闭')
  const first = refundLine.replace('*REFUND_P1', '_1')
  const last = first.replace('_1,', '_2,').replace('0.05', '11.95')
  const request = illustratedBill([first, closed, last])
  const p = await service.previewBill(request)
  expect(p.rows.map(r => r.reason)).toEqual(['fullyReversed', 'unsuccessful', 'fullyReversed'])
  expect(p.rows.filter(r => r.ignored)).toHaveLength(2)
  for (const lines of [
    [closed, first],
    [closed, first, last, first],
    [closed, first, last.replace('11.95', '12.00')],
    [closed, first, last.replace('饮用水', '牛奶')],
  ]) {
    expect((await service.previewBill(illustratedBill(lines))).rows.some(r => r.ignored)).toBe(false)
  }
  const rule = (await service.snapshot({})).rules!.defaults.find(r => r.id === 'default.refund')!
  const manual = await service.previewBill({ ...request, temporary: { ...rule, skipClosedRefunds: false } })
  expect(manual.rows[0]?.reason).toBe('closedPayment')
})

it('reduces net assets once for Huabei spending, refunds purchases and treats a payment as a transfer', async (test) => {
  const { service, path, fiber } = await fixture(test)
  for (const [name, kind, opening] of [
    ['余额宝', 'wallet', 100],
    ['花呗', 'credit', -20],
  ] as const) {
    expect(
      await service.execute(
        {
          kind: 'openFund',
          details: { name, kind, method: name, position: 0, note: '', institution: '', maturity: '' },
          currency: 'CNY',
          since: '2024-01-01T00:00:00Z',
          opening,
        },
        key(),
      ),
    ).toMatchObject({ status: 'applied' })
  }
  const request = illustratedBill([
    '2024-09-29 20:41:12,信用借还,小电,小电充电,支出,8,交易成功,power,花呗&商家单品优惠抵扣,',
    '2024-10-10 10:10:10,信用借还,花呗,自动还款-花呗|信用购9月账单,不计收支,15,还款成功,pay,余额宝,',
    purchase,
    refundLine,
  ])
  const p = await service.previewBill(request)
  expect(p.rows.map(r => r.state)).toEqual(['ready', 'ready', 'ready', 'ready'])
  expect(p.proposed).toEqual([])
  expect(p.rows[0]?.transaction.category).toBe('utilities')
  expect(p.rows[1]?.destination).toBe(p.rows[0]?.accountId)
  expect(
    await service.execute(
      { kind: 'importBill', input: { previewId: p.previewId, selectedRowIds: p.rows.map(r => r.rowId) } },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  const snap = await service.snapshot({})
  expect(snap.totals).toEqual([{ currency: 'CNY', expense: 19.95, income: 0, net: -19.95 }])
  expect(snap.assets?.totals).toEqual([{ currency: 'CNY', assets: 85, debt: 24.95, balance: 60.05 }])
  const card = snap.assets!.funds.find(f => f.kind === 'credit')!
  expect(card.balance).toBe(-24.95)
  expect(
    await service.execute(
      { kind: 'reconcile', id: card.id, actual: -30, expectedBalance: card.balance, note: '' },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  await fiber.dispose()
  const reopened = await fixture(test, path)
  expect((await reopened.service.snapshot({})).assets?.totals[0]).toMatchObject({ debt: 30, balance: 55 })
  expect((await reopened.service.previewBill(request)).rows.every(r => r.state === 'duplicate')).toBe(true)
})

it('matches credit card suffixes, reviews unclear repayments and distinguishes split payments from discounts', async (test) => {
  const { service } = await fixture(test)
  const p = await service.previewBill(
    illustratedBill([
      purchase.replace('花呗', '招商银行信用卡(1234)'),
      '2024-12-27 10:00:00,信用借还,招商银行信用卡（1234）,信用卡还款,不计收支,3,还款成功,pay,浦发银行储蓄卡(0001),',
      '2024-12-27 10:10:00,信用借还,银行,信用卡还款,不计收支,3,还款成功,unknown,余额宝,',
      purchase.replace('花呗', '花呗&余额宝').replace('12345678901234567890', 'split'),
      purchase.replace('花呗', '招商银行信用卡(4321)').replace('12345678901234567890', 'second'),
    ]),
  )
  expect(p.rows.map(r => r.reason)).toEqual(['', '', 'creditReview', 'creditReview', ''])
  expect(p.proposed?.filter(f => f.kind === 'credit')).toHaveLength(2)
  expect(p.rows[1]?.destination).toBe(p.rows[0]?.accountId)
  expect(p.rows[4]?.accountId).not.toBe(p.rows[0]?.accountId)
})

it('moves a historical purchase and its linked refund together and reverses the correction', async (test) => {
  const { service } = await fixture(test)
  const legacy = await service.previewBill(illustratedBill([purchase.replace('花呗', '-'), refundLine]))
  expect(
    await service.execute(
      { kind: 'importBill', input: { previewId: legacy.previewId, selectedRowIds: legacy.rows.map(r => r.rowId) } },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  const p = await service.previewBill({ ...illustratedBill([purchase, refundLine]), history: 'file' })
  expect(p.rows[0]?.linkedRefunds).toHaveLength(1)
  const id = key()
  expect(
    await service.execute(
      {
        kind: 'importBill',
        input: {
          previewId: p.previewId,
          selectedRowIds: p.rows.map(r => r.rowId),
          corrections: true,
          createFunds: p.proposed!.map(f => f.id),
        },
      },
      id,
    ),
  ).toMatchObject({ status: 'applied' })
  const snap = await service.snapshot({})
  expect(snap.transactions.every(r => r.accountId === p.proposed![0]!.id)).toBe(true)
  expect(snap.assets?.funds[0]).toMatchObject({ kind: 'credit', pending: true })
  expect(await service.execute({ kind: 'undoCorrections', id }, key())).toMatchObject({ status: 'applied' })
  expect((await service.snapshot({})).transactions.every(r => !r.accountId)).toBe(true)
})
it.for([5, 6])('migrates v%i balances unchanged and refuses to retype a funded account as credit', async (version, test) => {
  const first = await fixture(test)
  const details = {
    name: 'Card',
    kind: 'bank' as const,
    method: '',
    position: 0,
    note: '',
    institution: '',
    maturity: '',
  }
  await first.service.execute(
    { kind: 'openFund', details, opening: 120, since: '2024-01-01T00:00:00Z', currency: 'CNY' },
    key(),
  )
  await first.fiber.dispose()
  const db = new DatabaseSync(first.path)
  try {
    db.exec(
      `ALTER TABLE expense_fund DROP COLUMN investment;
       ${version === 5 ? 'ALTER TABLE expense_fund DROP COLUMN credit;' : ''}
       UPDATE true_north_domain_meta SET version=${version} WHERE domain='expense'; PRAGMA user_version=${version}`,
    )
  } finally {
    db.close()
  }
  const { service } = await fixture(test, first.path)
  const f = (await service.snapshot({})).assets!.funds[0]!
  expect(f).toMatchObject({ kind: 'bank', balance: 120 })
  expect(
    await service.execute(
      { kind: 'editFund', id: f.id, revision: f.revision, details: { ...details, kind: 'credit' }, archived: false },
      key(),
    ),
  ).toMatchObject({ status: 'rejected' })
})

it('creates a pending investment account for redemptions without posting principal as income', async (test) => {
  const { service } = await fixture(test)
  const request = illustratedBill([
    '2024-12-28 01:18:09,投资理财,蚂蚁财富-基金销售,某基金-卖出至余额宝,不计收支,88,交易成功,sale,余额宝,',
    '2024-12-27 10:41:53,转账红包,支付宝五福的红包,五福的红包,收入,1,交易成功,gift,-,',
    '2024-12-27 10:41:53,转账红包,张三,转账,支出,2,交易成功,personal,余额宝,',
    '2024-12-22 01:18:09,日用,商店,纸巾,支出,12,交易成功,a,浦发银行储蓄卡(4687)&浦发银行立减,',
    '2024-12-21 01:18:09,日用,商店,纸巾,支出,12,交易成功,b,浦发银行储蓄卡(4687),',
    '2024-12-20 01:18:09,日用,商店,纸巾,支出,12,交易成功,c,浦发银行储蓄卡(4688),',
  ])
  const p = await service.previewBill(request)
  expect(p.rows[0]).toMatchObject({ state: 'ready', internal: true })
  expect(p.rows[1]).toMatchObject({ state: 'ready', transaction: { category: 'other_income' } })
  expect(p.rows[2]).toMatchObject({ state: 'review', reason: 'externalTransfer' })
  expect(p.rows[3]?.accountId).toBe(p.rows[4]?.accountId)
  expect(p.rows[3]?.accountId).not.toBe(p.rows[5]?.accountId)
  const selectedRowIds = p.rows.filter(r => r.state === 'ready').map(r => r.rowId)
  const input = { previewId: p.previewId, selectedRowIds, createFunds: p.proposed!.map(f => f.id) }
  expect((await service.execute({ kind: 'importBill', input }, key())).status).toBe('applied')
  const assets = (await service.snapshot({})).assets
  expect(assets?.funds.find(f => f.id === p.rows[0]?.accountId)).toMatchObject({ kind: 'fundAccount', pending: true })
  expect((await service.previewBill(request)).rows.filter(r => r.state === 'duplicate')).toHaveLength(5)
})
