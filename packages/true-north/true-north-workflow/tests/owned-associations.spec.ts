/** Association receipts retain native ownership, monotonic revisions and exact retries against real SQLite. */
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import Workflow from '../src/index.ts'
import type * as W from '../src/types.ts'
import { mountOwnedAssociations } from './fixtures/owned-association.ts'

async function fixture(test: TestContext, path?: string) {
  const directory = await mkdtemp(join(tmpdir(), 'workflow-owned-association-')),
    ctx = new Context()
  const databasePath = path ?? join(directory, 'workflow.sqlite')
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  })
  await ctx.plugin(Workflow, {
    databasePath,
    eventBatchSize: 100,
    maxEventAttempts: 8,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 50, notificationRetryDelayMs: 1000,
  })
  const native = await mountOwnedAssociations(ctx)
  const target = async () =>
    (await ctx.trueNorthWorkflow.snapshot()).associations.find(row => row.owner.id === 'target')
  return { ctx, path: databasePath, native, target }
}

it('commits one native association receipt, replays it after reload and rejects a changed request identity', async (test) => {
  const f = await fixture(test),
    { plan, execution } = await f.native.trigger()
  if (!execution) throw new Error('Expected the actual forward invocation')
  expect(execution.result).toMatchObject({
    status: 'applied',
    output: { associationRevision: '1', sourceKey: execution.context.idempotencyKey },
  })
  const original = await f.target()
  expect(original).toMatchObject({ revision: 1, enabled: true })
  expect(await f.ctx.trueNorthWorkflow.associateOwned(execution.input, execution.context)).toEqual(execution.result)
  expect(
    await f.ctx.trueNorthWorkflow.associateOwned({ ...execution.input, enabled: false }, execution.context),
  ).toMatchObject({ status: 'rejected', code: 'idempotencyCollision' })
  await f.ctx.fiber.dispose()
  const reopened = await fixture(test, f.path)
  expect(await reopened.ctx.trueNorthWorkflow.associateOwned(execution.input, execution.context)).toEqual(
    execution.result,
  )
  expect(await reopened.target()).toEqual(original)
  expect((await reopened.ctx.trueNorthWorkflow.snapshot()).plans.find(row => row.id === plan.id)?.status).toBe(
    'completed',
  )
})

it('disables a newly created association on inverse and leaves later user edits untouched on exact retries', async (test) => {
  const f = await fixture(test),
    { plan, execution } = await f.native.trigger()
  if (!execution) throw new Error('Expected the forward receipt')
  expect(await f.ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'applied' })
  const after = await f.target(),
    inverse = f.native.inverses.get(plan.id)
  if (!after || !inverse) throw new Error('Expected the association inverse')
  expect(after).toMatchObject({ revision: 2, enabled: false })
  expect(await f.ctx.trueNorthWorkflow.associate({ ...f.native.input(2), enabled: true })).toMatchObject({
    status: 'updated',
  })
  const edited = await f.target()
  expect(
    await f.ctx.trueNorthWorkflow.reverseAssociationOwned(execution.context.idempotencyKey, inverse),
  ).toMatchObject({
    status: 'applied',
    output: { associationRevision: '2', sourceKey: execution.context.idempotencyKey },
  })
  expect(await f.ctx.trueNorthWorkflow.associateOwned(execution.input, execution.context)).toEqual(execution.result)
  expect(await f.target()).toEqual(edited)
})

it('restores a reviewed prior selection with a newer revision and refuses an independent edit before inverse', async (test) => {
  const f = await fixture(test)
  await f.ctx.trueNorthWorkflow.associate({ ...f.native.input(), enabled: false })
  const before = await f.target(),
    first = await f.native.trigger(1)
  expect(await f.ctx.trueNorthWorkflow.rollback(first.plan.id, first.plan.revision, true)).toMatchObject({
    status: 'applied',
  })
  expect(await f.target()).toEqual({ ...before, revision: 3 })
  const second = await f.native.trigger(3)
  await f.ctx.trueNorthWorkflow.associate({ ...f.native.input(4), enabled: false })
  const edited = await f.target()
  expect(await f.ctx.trueNorthWorkflow.rollback(second.plan.id, second.plan.revision, true)).toMatchObject({
    status: 'conflict',
  })
  expect(await f.target()).toEqual(edited)
})

it('does not grant a reversible resource for an identical external selection or a different native plan', async (test) => {
  const f = await fixture(test)
  await f.ctx.trueNorthWorkflow.associate(f.native.input())
  const original = await f.target(),
    same = await f.native.trigger(1)
  expect(same.execution?.result).toEqual({ status: 'noop', reason: 'alreadyApplied' })
  expect(await f.ctx.trueNorthWorkflow.rollback(same.plan.id, same.plan.revision, true)).toMatchObject({
    status: 'rejected',
  })
  expect(await f.target()).toEqual(original)
  const owned = await f.native.trigger(null, 'other'),
    foreign = await f.native.trigger(null, 'foreign')
  if (!owned.execution || !foreign.execution) throw new Error('Expected both actual native plans')
  expect(owned.execution.result).toMatchObject({ status: 'applied' })
  expect(foreign.execution.result).toMatchObject({ status: 'applied' })
  f.native.inverseSources.set(foreign.plan.id, owned.execution.context.idempotencyKey)
  const beforeForeignInverse = (await f.ctx.trueNorthWorkflow.snapshot()).associations
  expect(await f.ctx.trueNorthWorkflow.rollback(foreign.plan.id, foreign.plan.revision, true)).toMatchObject({
    status: 'rejected',
    code: 'precondition',
  })
  const ticket = (await f.ctx.trueNorthWorkflow.snapshot()).tickets.find(row => row.planId === foreign.plan.id)
  expect(ticket).toMatchObject({ phase: 'compensation', status: 'open' })
  expect(ticket?.result).toMatchObject({ status: 'rejected', code: 'precondition' })
  expect((await f.ctx.trueNorthWorkflow.snapshot()).associations).toEqual(beforeForeignInverse)
  const { planId: _planId, nodeKey: _nodeKey, ...unowned } = owned.execution.context
  expect(await f.ctx.trueNorthWorkflow.associateOwned(owned.execution.input, unowned)).toMatchObject({
    status: 'rejected',
    code: 'precondition',
  })
})

it('keeps private receipts immutable and refuses a damaged receipt before admitting further writes', async (test) => {
  const f = await fixture(test)
  await f.native.trigger()
  await f.ctx.fiber.dispose()
  const db = new DatabaseSync(f.path)
  try {
    const overwrite = () => {
      db.exec(
        "UPDATE workflow_association_receipt SET value=json_set(value,'$.result.output.associationRevision','99')",
      )
    }
    expect(overwrite).toThrow('Association receipts are immutable')
    db.exec(
      "DROP TRIGGER workflow_association_receipt_immutable; UPDATE workflow_association_receipt SET value=json_set(value,'$.result.output.associationRevision','99')",
    )
  } finally {
    db.close()
  }
  const rejected = new Context()
  test.onTestFinished(() => rejected.fiber.dispose())
  await expect(
    rejected.plugin(Workflow, {
      databasePath: f.path,
      eventBatchSize: 10,
      maxEventAttempts: 2,
      diagnosticTextChars: 400,
      diagnosticArrayItems: 20,
      resourcePageSize: 10, notificationRetryDelayMs: 1000,
    }),
  ).rejects.toMatchObject({ code: 'business-workflow/history-invalid' })
})

it('upgrades schema three atomically without inventing historical receipts and refuses damaged or future stores', async (test) => {
  const f = await fixture(test)
  await f.ctx.trueNorthWorkflow.associate(f.native.input())
  await f.ctx.fiber.dispose()
  let db = new DatabaseSync(f.path)
  const original = db.prepare('SELECT key,value FROM workflow_association').all()
  db.exec('DROP TABLE workflow_association_review; DROP TABLE workflow_association_receipt; DROP INDEX IF EXISTS workflow_schedule_unique; PRAGMA user_version = 3')
  db.close()
  const next = await fixture(test, f.path)
  await next.ctx.fiber.dispose()
  db = new DatabaseSync(f.path)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
  expect(db.prepare('SELECT key,value FROM workflow_association').all()).toEqual(original)
  expect(db.prepare('SELECT * FROM workflow_association_receipt').all()).toEqual([])
  db.exec('DROP TABLE workflow_association_review; DROP TABLE workflow_association_receipt; DROP INDEX IF EXISTS workflow_schedule_unique; PRAGMA user_version = 3')
  db.prepare('UPDATE workflow_association SET value = ?').run('{}')
  db.close()
  const damaged = new Context()
  test.onTestFinished(() => damaged.fiber.dispose())
  await expect(
    damaged.plugin(Workflow, {
      databasePath: f.path,
      eventBatchSize: 10,
      maxEventAttempts: 2,
      diagnosticTextChars: 400,
      diagnosticArrayItems: 20,
      resourcePageSize: 10, notificationRetryDelayMs: 1000,
    }),
  ).rejects.toMatchObject({ code: 'business-workflow/history-invalid' })
  await damaged.fiber.dispose()
  db = new DatabaseSync(f.path)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(3)
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='workflow_association_receipt'").get()).toBeUndefined()
  db.exec('PRAGMA user_version = 8')
  db.close()
  const future = new Context()
  test.onTestFinished(() => future.fiber.dispose())
  await expect(
    future.plugin(Workflow, {
      databasePath: f.path,
      eventBatchSize: 10,
      maxEventAttempts: 2,
      diagnosticTextChars: 400,
      diagnosticArrayItems: 20,
      resourcePageSize: 10, notificationRetryDelayMs: 1000,
    }),
  ).rejects.toMatchObject({ code: 'business-workflow/schema-version' })
})

it('retains reviewed user receipts across concurrent retries, independent edits and reopening without native ownership', async (test) => {
  const f = await fixture(test),
    input = f.native.input(),
    id = brandString<W.WorkflowAssociationCommandId>('reviewed-first')
  expect(await f.ctx.trueNorthWorkflow.associationReceipt(id, input)).toBeNull()
  const results = await Promise.all([
    f.ctx.trueNorthWorkflow.associateReviewed(id, input),
    f.ctx.trueNorthWorkflow.associateReviewed(id, structuredClone(input)),
  ])
  expect(results[0]).toMatchObject({ status: 'updated', value: { revision: 1, enabled: true } })
  expect(results[1]).toEqual(results[0])
  expect(await f.ctx.trueNorthWorkflow.associationReceipt(id, input)).toEqual(results[0])
  await expect(f.ctx.trueNorthWorkflow.associationReceipt(id, { ...input, enabled: false })).rejects.toMatchObject({
    code: 'business-workflow/invalid-input',
  })
  expect(await f.ctx.trueNorthWorkflow.associateReviewed(id, { ...input, enabled: false })).toMatchObject({
    status: 'rejected',
  })
  await f.ctx.trueNorthWorkflow.associate({ ...input, expectedRevision: 1, enabled: false })
  const current = await f.target()
  expect(current).toMatchObject({ revision: 2, enabled: false })
  await f.ctx.fiber.dispose()
  const reopened = await fixture(test, f.path)
  expect(await reopened.ctx.trueNorthWorkflow.associateReviewed(id, input)).toEqual(results[0])
  expect(await reopened.ctx.trueNorthWorkflow.associationReceipt(id, input)).toEqual(results[0])
  expect(await reopened.target()).toEqual(current)
  const db = new DatabaseSync(f.path, { readOnly: true })
  try {
    expect(db.prepare('SELECT count(*) AS count FROM workflow_association_review').get()?.count).toBe(1)
    expect(db.prepare('SELECT count(*) AS count FROM workflow_association_receipt').get()?.count).toBe(0)
  } finally {
    db.close()
  }
})

it('captures user input before asynchronous admission and keeps clearing an association exactly retryable', async (test) => {
  const f = await fixture(test),
    input = f.native.input(),
    id = brandString<W.WorkflowAssociationCommandId>('reviewed-captured')
  const pending = f.ctx.trueNorthWorkflow.associateReviewed(id, input)
  input.enabled = false
  expect(await pending).toMatchObject({ status: 'updated', value: { revision: 1, enabled: true } })
  const clearId = brandString<W.WorkflowAssociationCommandId>('reviewed-clear')
  const clear = { ...f.native.input(1), definitionId: null }
  expect(await f.ctx.trueNorthWorkflow.associateReviewed(clearId, clear)).toEqual({ status: 'updated', value: null })
  expect(await f.ctx.trueNorthWorkflow.associateReviewed(clearId, clear)).toEqual({ status: 'updated', value: null })
  expect(await f.target()).toMatchObject({ revision: 2, enabled: false })
})

it('retains a known association conflict and requires a newly reviewed identity and revision', async (test) => {
  const f = await fixture(test),
    input = f.native.input()
  await f.ctx.trueNorthWorkflow.associate(input)
  const id = brandString<W.WorkflowAssociationCommandId>('reviewed-stale')
  const original = await f.ctx.trueNorthWorkflow.associateReviewed(id, input)
  expect(original).toEqual({ status: 'conflict', actualRevision: 1 })
  await f.ctx.trueNorthWorkflow.associate({ ...input, expectedRevision: 1, enabled: false })
  expect(await f.ctx.trueNorthWorkflow.associateReviewed(id, input)).toEqual(original)
  expect(
    await f.ctx.trueNorthWorkflow.associateReviewed(brandString<W.WorkflowAssociationCommandId>('reviewed-refreshed'), {
      ...input,
      expectedRevision: 2,
    }),
  ).toMatchObject({ status: 'updated', value: { revision: 3, enabled: true } })
})

it('rolls the association back when its reviewed receipt cannot commit and permits the unchanged retry', async (test) => {
  const f = await fixture(test),
    id = brandString<W.WorkflowAssociationCommandId>('reviewed-atomic'),
    input = f.native.input()
  await f.ctx.trueNorthWorkflow.recover()
  const db = new DatabaseSync(f.path)
  try {
    db.exec(
      "CREATE TRIGGER deny_review_receipt BEFORE INSERT ON workflow_association_review BEGIN SELECT RAISE(ABORT, 'injected receipt failure'); END",
    )
    await expect(f.ctx.trueNorthWorkflow.associateReviewed(id, input)).rejects.toMatchObject({
      code: 'business-workflow/storage',
    })
    expect(await f.target()).toBeUndefined()
    expect(db.prepare('SELECT count(*) AS count FROM workflow_association_review').get()?.count).toBe(0)
    db.exec('DROP TRIGGER deny_review_receipt')
    expect(await f.ctx.trueNorthWorkflow.associateReviewed(id, input)).toMatchObject({
      status: 'updated',
      value: { revision: 1 },
    })
    expect(() =>{  db.exec("UPDATE workflow_association_review SET value=json_set(value,'$.inputHash','bad')") }).toThrow(
      'Reviewed association receipts are immutable',
    )
  } finally {
    db.close()
  }
})

it('upgrades generation four without rewriting owned receipts and refuses a corrupt reviewed result', async (test) => {
  const f = await fixture(test)
  await f.native.trigger()
  await f.ctx.fiber.dispose()
  let db = new DatabaseSync(f.path)
  const original = db.prepare('SELECT key,value FROM workflow_association_receipt').all()
  db.exec('DROP TABLE workflow_association_review; DROP INDEX IF EXISTS workflow_schedule_unique; PRAGMA user_version = 4')
  db.close()
  const reopened = await fixture(test, f.path)
  const id = brandString<W.WorkflowAssociationCommandId>('reviewed-corrupt'),
    input = reopened.native.input(null, 'new-target')
  await reopened.ctx.trueNorthWorkflow.associateReviewed(id, input)
  await reopened.ctx.fiber.dispose()
  db = new DatabaseSync(f.path)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
  expect(db.prepare('SELECT key,value FROM workflow_association_receipt').all()).toEqual(original)
  db.exec(
    "DROP TRIGGER workflow_association_review_immutable; UPDATE workflow_association_review SET value=json_set(value,'$.result.value.revision',99)",
  )
  db.close()
  const rejected = new Context()
  test.onTestFinished(() => rejected.fiber.dispose())
  await expect(
    rejected.plugin(Workflow, {
      databasePath: f.path,
      eventBatchSize: 10,
      maxEventAttempts: 2,
      diagnosticTextChars: 400,
      diagnosticArrayItems: 20,
      resourcePageSize: 10, notificationRetryDelayMs: 1000,
    }),
  ).rejects.toMatchObject({ code: 'business-workflow/history-invalid' })
})

it('does not persist a conflict receipt on associateOwned so retryWithRevision can succeed under the same key', async (test) => {
  const f = await fixture(test)
  await f.ctx.trueNorthWorkflow.associate({ ...f.native.input(), enabled: false })
  const stale = await f.native.trigger(null)
  expect(stale.execution?.result).toMatchObject({ status: 'conflict', actualRevision: '1' })
  const ticket = (await f.ctx.trueNorthWorkflow.snapshot()).tickets.find(row => row.planId === stale.plan.id && row.status === 'open')
  expect(ticket).toBeDefined()
  const retried = await f.ctx.trueNorthWorkflow.resolveConflict({
    ticketId: ticket!.id,
    revision: ticket!.revision,
    action: 'retryWithRevision',
    expectedRevision: '1',
  })
  expect(retried).toMatchObject({ status: 'applied' })
  const plan = (await f.ctx.trueNorthWorkflow.snapshot()).plans.find(row => row.id === stale.plan.id)
  expect(plan?.status).toBe('completed')
})
