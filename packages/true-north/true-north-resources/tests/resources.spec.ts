/** Actual SQLite records and native MCP tools preserve current reads separately from conflict evidence. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import McpResources from '@deepseek-ai/dsh-mcp-resources'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import Growth from '@deepseek-ai/dsh-true-north-growth'
import Expense from '@deepseek-ai/dsh-true-north-expense'
import Inventory from '@deepseek-ai/dsh-true-north-inventory'
import Library from '@deepseek-ai/dsh-true-north-library'
import Travel from '@deepseek-ai/dsh-true-north-travel'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import type { GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import type { InventoryCommandId } from '@deepseek-ai/dsh-true-north-inventory/types'
import type { TravelCommandId } from '@deepseek-ai/dsh-true-north-travel/types'
import type { Config as LibraryConfig } from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import { expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import * as Resources from '../src/index.ts'
import { openResourceConflict } from './fixtures/conflict.ts'

const readSchema = z.object({ contents: z.array(z.object({ uri: z.string(), text: z.string() })) })
const listSchema = z.object({
  resources: z.array(z.object({ uri: z.string(), name: z.string() })),
  nextCursor: z.string().optional(),
})
function libraryConfig(root: string): LibraryConfig {
  return {
    databasePath: join(root, 'library.sqlite'),
    documentsPath: join(root, 'documents'),
    maxBatchItems: 10,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
  }
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-resource-sqlite-')),
    ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(McpResources)
  const fiber = await ctx.plugin(Resources, { pageSize: 2, maxOutputBytes: 16384 })
  let sequence = 0
  const call = (name: string, args: Record<string, string>) =>
    executeToolFixture(ctx, {
      name,
      arguments: { server: 'true-north', ...args },
      callId: ToolCallId(`resource-${++sequence}`),
      signal: new AbortController().signal,
    })
  return { ctx, root, fiber, call }
}

it('exposes only original collections through the existing three MCP tools and withdraws them on removal', async () => {
  const { ctx, root, fiber, call } = await fixture()
  await ctx.plugin(Growth, {
    databasePath: join(root, 'growth.sqlite'),
    catchUpBatchSize: 100,
    eventBatchSize: 100,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 10,
    notificationRetryDelayMs: 10,
    timeZone: 'Asia/Shanghai',
  })
  await ctx.plugin(Expense, {
    databasePath: join(root, 'expense.sqlite'),
    maxImportFileBytes: 1024,
    maxImportRows: 100,
    maxImportRecordSize: 8192,
    maxPreviews: 4,
    previewTtlMs: 60000,
    maxCurrencyAssignmentRecords: 100,
    statementIntervalMs: 3600000,
    statementDebounceMs: 0,
    notificationRetryDelayMs: 10,
  })
  await ctx.plugin(Inventory, { databasePath: join(root, 'inventory.sqlite') })
  await ctx.plugin(Library, libraryConfig(root))
  await ctx.plugin(Travel, { databasePath: join(root, 'travel.sqlite'), maxTripComponents: 100, eventBatchSize: 100 })
  await ctx.trueNorthGrowth.execute(
    { kind: 'createTodo', input: { name: 'A real todo', planDate: '2099-01-01' } },
    brandString<GrowthCommandId>('resource-todo'),
  )
  await ctx.trueNorthExpense.execute(
    {
      kind: 'createTransaction',
      input: { type: 'expense', amount: 12.5, currency: 'CNY', category: 'dining', description: 'Lunch' },
    },
    brandString<ExpenseCommandId>('resource-expense'),
  )
  await ctx.trueNorthInventory.execute(
    {
      kind: 'createItem',
      input: { name: 'Filter', quantity: 3, locationName: 'Kitchen', minStock: 4, targetStock: 8 },
    },
    brandString<InventoryCommandId>('resource-stock'),
  )
  await ctx.trueNorthLibrary.execute(
    { kind: 'createBookmark', input: { title: 'Reference', url: 'https://example.com/read' } },
    brandString<LibraryCommandId>('resource-bookmark'),
  )
  await ctx.trueNorthTravel.execute(
    {
      kind: 'createTrip',
      input: {
        title: 'Visit',
        legs: [
          { origin: 'Shanghai', destination: 'Hangzhou', departAt: '2099-01-01T08:00', arriveAt: '2099-01-01T10:00' },
        ],
        activities: [{ title: 'Lake', kind: 'attraction' }],
        purchases: [{ title: 'Ticket', kind: 'train' }],
        actions: [{ title: 'Book ticket', scheduleMode: 'absolute', absoluteDueAt: '2099-01-01T07:00' }],
      },
    },
    brandString<TravelCommandId>('resource-trip'),
  )
  expect(
    ctx.tools
      .schemas()
      .map(row => row.name)
      .sort(),
  ).toEqual(['list_mcp_resource_templates', 'list_mcp_resources', 'read_mcp_resource'])
  const templates: string[] = []
  let cursor: string | undefined
  do {
    const result = await call('list_mcp_resource_templates', cursor ? { cursor } : {})
    expect(result.isError).toBe(false)
    const page = z
      .object({ resourceTemplates: z.array(z.object({ uriTemplate: z.string() })), nextCursor: z.string().optional() })
      .parse(result.value)
    templates.push(...page.resourceTemplates.map(row => row.uriTemplate))
    cursor = page.nextCursor
  } while (cursor)
  expect(templates).toHaveLength(13)
  expect(templates.some(uri => uri.includes('accounts'))).toBe(false)
  const records = []
  cursor = undefined
  do {
    const result = await call('list_mcp_resources', cursor ? { cursor } : {})
    expect(result.isError).toBe(false)
    const page = listSchema.parse(result.value)
    records.push(...page.resources)
    cursor = page.nextCursor
  } while (cursor)
  expect(records).toHaveLength(11)
  for (const record of records) {
    const result = await call('read_mcp_resource', { uri: record.uri })
    expect(result.isError).toBe(false)
    const value = z.record(z.string(), z.json()).parse(JSON.parse(readSchema.parse(result.value).contents[0]!.text))
    expect(value.id).toBeDefined()
    if (!record.uri.includes('/movements/')) expect(value.revision).toBe(1)
    if (record.uri.includes('/items/'))
      expect(value).toMatchObject({ totalQuantity: 3, lowStock: true, restockQuantity: 5 })
    if (record.uri.includes('/transactions/')) expect(value).toMatchObject({ amount: 12.5, currency: 'CNY' })
  }
  await fiber.dispose()
  expect(ctx.tools.schemas()).toEqual([])
  expect((await ctx.trueNorthLibrary.snapshot({})).items).toHaveLength(1)
})

it('reads a new SQLite version after a conflict without changing its old evidence or producing a receipt', async () => {
  const { ctx, root, call } = await fixture()
  const libraryFiber = await ctx.plugin(Library, libraryConfig(root))
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 100,
    maxEventAttempts: 8,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 50, notificationRetryDelayMs: 1000,
  })
  const created = await ctx.trueNorthLibrary.execute(
    { kind: 'createBookmark', input: { title: 'At conflict', url: 'https://example.com/conflict' } },
    brandString<LibraryCommandId>('conflict-record'),
  )
  if (created.status !== 'applied' || !created.output.id) throw new Error('Expected the source bookmark')
  const item = (await ctx.trueNorthLibrary.snapshot({})).items.find(row => row.id === created.output.id)
  if (!item) throw new Error('Expected the actual bookmark identity')
  await openResourceConflict(ctx, created.resource.uri)
  const evidence = (await ctx.trueNorthWorkflow.snapshot()).tickets
  expect(evidence[0]).toMatchObject({
    status: 'open',
    result: { actualRevision: '1', current: { title: 'At conflict' } },
  })
  expect(
    await ctx.trueNorthLibrary.execute(
      { kind: 'updateBookmark', id: item.id, expectedRevision: 1, input: { title: 'Current value' } },
      brandString<LibraryCommandId>('independent-update'),
    ),
  ).toMatchObject({ status: 'applied' })
  const database = new DatabaseSync(join(root, 'library.sqlite'), { readOnly: true })
  onTestFinished(() => {
    database.close()
  })
  const receipts = database.prepare('SELECT count(*) AS total FROM library_receipt').get()
  const result = await call('read_mcp_resource', { uri: created.resource.uri })
  expect(result.isError).toBe(false)
  expect(JSON.parse(readSchema.parse(result.value).contents[0]!.text)).toMatchObject({
    title: 'Current value',
    revision: 2,
  })
  expect((await ctx.trueNorthWorkflow.snapshot()).tickets).toEqual(evidence)
  expect(database.prepare('SELECT count(*) AS total FROM library_receipt').get()).toEqual(receipts)
  await ctx.trueNorthLibrary.execute(
    { kind: 'deleteItem', id: item.id, expectedRevision: 2 },
    brandString<LibraryCommandId>('delete-after-read'),
  )
  expect(await call('read_mcp_resource', { uri: created.resource.uri })).toMatchObject({
    isError: true,
    error: { info: { code: 'RESOURCE_NOT_FOUND' } },
  })
  await libraryFiber.dispose()
  expect(await call('read_mcp_resource', { uri: created.resource.uri })).toMatchObject({
    isError: true,
    error: { info: { code: 'RESOURCE_PROVIDER_UNAVAILABLE' } },
  })
})

it.each(['domain', 'resources'] as const)(
  'drains a real domain read before %s plugin disposal settles',
  async (kind) => {
    const { ctx, root, fiber, call } = await fixture()
    const library = await ctx.plugin(Library, libraryConfig(root))
    const created = await ctx.trueNorthLibrary.execute(
      { kind: 'createBookmark', input: { title: 'In flight', url: 'https://example.com/drain' } },
      brandString<LibraryCommandId>('drain-source'),
    )
    if (created.status !== 'applied') throw new Error('Expected a real source bookmark')
    const entered = Promise.withResolvers<undefined>(),
      release = Promise.withResolvers<undefined>()
    const snapshot = ctx.trueNorthLibrary.snapshot.bind(ctx.trueNorthLibrary)
    const hook = vi.spyOn(ctx.trueNorthLibrary, 'snapshot').mockImplementation(async (query) => {
      const value = await snapshot(query)
      entered.resolve(undefined)
      await release.promise
      return value
    })
    const pending = call('read_mcp_resource', { uri: created.resource.uri })
    let disposal: Promise<void> | undefined
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error('The resource call settled before its read barrier')
        }),
      ])
      let disposed = false
      disposal = (kind === 'domain' ? library : fiber).dispose().then(() => {
        disposed = true
      })
      await Promise.resolve()
      expect(disposed).toBe(false)
      release.resolve(undefined)
      expect(await pending).toMatchObject({ isError: true, error: { info: { code: 'RESOURCE_PROVIDER_UNAVAILABLE' } } })
      await disposal
      expect(disposed).toBe(true)
      hook.mockRestore()
      if (kind === 'resources') {
        expect((await ctx.trueNorthLibrary.snapshot({})).items).toHaveLength(1)
        expect(ctx.tools.schemas()).toEqual([])
      } else
        expect(await call('read_mcp_resource', { uri: created.resource.uri })).toMatchObject({
          isError: true,
          error: { info: { code: 'RESOURCE_PROVIDER_UNAVAILABLE' } },
        })
    } finally {
      release.resolve(undefined)
      await Promise.allSettled([pending, ...(disposal ? [disposal] : [])])
      hook.mockRestore()
    }
  },
)
