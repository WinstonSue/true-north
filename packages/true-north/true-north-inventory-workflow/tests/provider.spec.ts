/** Native providers expose real resource reads and roll back their own stock plan without deleting audit rows. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished } from 'vitest'
import Inventory from '@deepseek-ai/dsh-true-north-inventory'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import * as Provider from '../src/index.ts'
import { startInventoryPlan } from './fixtures/plan.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-inventory-provider-')),
    ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Inventory, { databasePath: join(root, 'inventory.sqlite') })
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 100,
    maxEventAttempts: 8,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 50, notificationRetryDelayMs: 1000,
  })
  const fiber = await ctx.plugin(Provider, { eventBatchSize: 10, retryDelayMs: 10 })
  return { ctx, fiber }
}
it('publishes complete resource, event, review and paired command capabilities and removes them on unload', async () => {
  const f = await fixture(),
    catalog = f.ctx.trueNorthWorkflow.catalog()
  expect(Object.keys(catalog.commands)).toHaveLength(8)
  expect(Object.keys(catalog.resources)).toHaveLength(3)
  expect(Object.keys(catalog.events)).toHaveLength(5)
  expect(Object.keys(catalog.workspaces)).toHaveLength(4)
  expect(catalog.commands['inventory.createItem']?.compensate).toBe('inventory.compensateItem')
  for (const id of ['recordInbound', 'recordOutbound', 'adjustStock'])
    expect(catalog.commands[`inventory.${id}`]?.compensate).toBe('inventory.compensateMovement')
  expect(catalog.commands['inventory.readItem']?.readOnly).toBe(true)
  expect(
    (await f.ctx.trueNorthWorkflow.searchResources(brandString<W.WorkflowResourceKindId>('inventory.item'), '', 0))
      .items,
  ).toEqual([])
  const invalid = await f.ctx.trueNorthWorkflow.runCommand({
    commandId: brandString<W.WorkflowContributionId>('inventory.compensateMovement'),
    idempotencyKey: brandString<W.WorkflowCommandKey>('foreign-uri'),
    input: { uri: 'tn://library/documents/foreign', expectedRevision: '1' },
  })
  expect(invalid.status).toBe('rejected')
  await f.fiber.dispose()
  expect(f.ctx.trueNorthWorkflow.catalog().commands).toEqual({})
  expect((await f.ctx.trueNorthInventory.snapshot()).items).toEqual([])
})
it('executes and compensates an actual event-triggered four-action plan in reverse order', async () => {
  const f = await fixture(),
    plan = await startInventoryPlan(f.ctx),
    before = await f.ctx.trueNorthInventory.snapshot()
  const item = before.items.find(row => row.name === 'Plan stock')
  expect(item?.totalQuantity).toBe(4)
  expect(before.movements).toHaveLength(4)
  expect(await f.ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'applied' })
  const after = await f.ctx.trueNorthInventory.snapshot()
  expect(after.items.find(row => row.id === item?.id)).toMatchObject({
    totalQuantity: 0,
    archived: true,
    revision: 8,
  })
  expect(after.movements).toHaveLength(8)
  for (const original of before.movements)
    expect(after.movements.find(row => row.id === original.id)).toEqual(original)
  expect(await f.ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'noop' })
  expect((await f.ctx.trueNorthInventory.snapshot()).movements).toHaveLength(8)
})
