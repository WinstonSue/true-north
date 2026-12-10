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
    database.exec('DROP TRIGGER expense_event_immutable; DROP TABLE expense_event; PRAGMA user_version = 1')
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
    database.exec('PRAGMA user_version = 3')
  } finally {
    database.close()
  }
  await expect(fixture(test, first.path)).rejects.toMatchObject({ code: 'expense/schema-version' })
  const preserved = new DatabaseSync(first.path, { readOnly: true })
  try {
    expect(preserved.prepare('PRAGMA user_version').get()?.user_version).toBe(3)
    expect(preserved.prepare('SELECT count(*) AS total FROM expense_transaction').get()?.total).toBe(1)
    expect(preserved.prepare('SELECT count(*) AS total FROM expense_event').get()?.total).toBe(1)
  } finally {
    preserved.close()
  }
})
