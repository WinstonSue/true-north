/** Real workflow and automation stores recover the committed feed without another domain event. */
import { EventEmitter, on } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { expect, it, vi, type TestContext } from 'vitest'
import Automation from '../src/index.ts'
import { AutomationError } from '../src/error.ts'
import type * as T from '../src/types.ts'

async function fixture(test: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'automation-feed-')), ctx = new Context(), notices = new EventEmitter()
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Workflow, { databasePath: join(root, 'workflow.sqlite'), eventBatchSize: 100, maxEventAttempts: 8,
    diagnosticTextChars: 400, diagnosticArrayItems: 20, resourcePageSize: 50, notificationRetryDelayMs: 1000 })
  const workflow = ctx.trueNorthWorkflow
  ctx.effect(() => workflow.registerProvider({ namespace: 'fixture', events: { changed: { payloadSchema: { type: 'object' } } } }))
  // Only the explicit fixture notice wakes the stream; durable events remain real.
  vi.spyOn(workflow, 'watch').mockImplementation(async function* (signal) {
    const changes = on(notices, 'changed', { signal })
    try { yield await workflow.snapshot(); for await (const [] of changes) yield await workflow.snapshot() }
    catch (error) { if (!signal.aborted) throw error }
    finally { await changes.return?.() }
  })
  const failures: unknown[] = []
  ctx.logger.exporter({ levels: { default: 3 }, export: ({ type, args }) => { if (type === 'error') failures.push(args[0]) } })
  const application = ctx.plugin(Automation, { databasePath: join(root, 'automation.sqlite'), pollIntervalMs: 10,
    pageSize: 100, maxDepth: 8, maxInputBytes: 262144, maxResultItems: 100, ingressPath: '', ingressSecretRef: '',
    ingressSource: 'http', publicUrl: '', replyLifetimeMs: 604800000, notificationRetryDelayMs: 30000 })
  await application
  const automation = ctx.trueNorthAutomation
  await expect.poll(() => automation.checkpoint('workflow-feed')).toBe('0')
  await automation.saveRule({ requestId: brandString<T.AutomationRequestId>('save'), rule: {
    id: brandString<T.AutomationRuleId>('business'), title: 'Business fact', enabled: true, source: 'business',
    eventTypes: ['fixture.changed'], action: { kind: 'assistant', instructions: 'Inspect the fact.', preset: 'personal' },
    outputSchema: { type: 'object' }, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [],
  } })
  const emit = () => workflow.emit({ id: brandString<W.WorkflowEventId>('one'),
    type: brandString<W.WorkflowContributionId>('fixture.changed'), payload: { value: 1 }, owners: [] })
  return { ctx, application, automation, notices, failures, emit }
}

for (const phase of ['before commit', 'after commit'] as const) it(`retries a failed ingest ${phase} without further workflow notices`, async (test) => {
  const f = await fixture(test)
  const original = f.automation.ingestCommitted.bind(f.automation)
  const ingest = vi.spyOn(f.automation, 'ingestCommitted').mockImplementationOnce(async (...args) => {
    if (phase === 'after commit') await original(...args)
    throw new AutomationError('AUTOMATION_CONFIGURATION', 'Transient fixture admission failure.')
  })
  await f.emit()
  f.notices.emit('changed')
  await expect.poll(() => f.automation.checkpoint('workflow-feed')).toBe('1')
  expect((await f.automation.snapshot()).operations).toHaveLength(1)
  expect(ingest.mock.calls.length).toBeGreaterThanOrEqual(2)
  expect(ingest.mock.calls[0]?.[1]).toBe('1')
  expect(ingest.mock.calls[1]?.[1]).toBe('1')
  expect(f.failures).toHaveLength(1)
})

it('drains active feed admission before releasing its storage on unload', async (test) => {
  const f = await fixture(test), entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const original = f.automation.ingestCommitted.bind(f.automation), order: string[] = []
  vi.spyOn(f.automation, 'ingestCommitted').mockImplementation(async (...args) => {
    entered.resolve(undefined)
    await release.promise
    try { return await original(...args) }
    finally { order.push('settled') }
  })
  try {
    await f.emit()
    f.notices.emit('changed')
    await entered.promise
    const closing = f.application.dispose().then(() => { order.push('closed') })
    release.resolve(undefined)
    await closing
    expect(order).toEqual(['settled', 'closed'])
    expect(f.notices.listenerCount('changed')).toBe(0)
    expect(f.failures).toEqual([])
  } finally { release.resolve(undefined) }
})
