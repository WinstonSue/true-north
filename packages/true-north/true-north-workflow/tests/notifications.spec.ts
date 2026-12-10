/** Real source records recover inbox attention after either service was unavailable. */
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Notifications from '@deepseek-ai/dsh-true-north-notifications'
import type { NotificationId } from '@deepseek-ai/dsh-true-north-notifications/types'
import { afterEach, expect, it, vi } from 'vitest'
import Workflow from '../src/index.ts'
import { WorkflowNotificationDelivery } from '../src/notifications.ts'
import type * as W from '../src/types.ts'

afterEach(() => {
  vi.useRealTimers()
})

it('recovers pending confirmations when the inbox loads late and reads settled work after inbox restart', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'workflow-inbox-'))
  const ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 10,
    maxEventAttempts: 2,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 10,
    notificationRetryDelayMs: 1000,
  })
  const contribution = (id: string) => brandString<W.WorkflowContributionId>(`inbox.${id}`)
  const owner: W.WorkflowResourceOwner = {
    namespace: 'inbox',
    kind: 'item',
    id: brandString<W.WorkflowOwnerResourceId>('item'),
  }
  const fields: W.JsonSchemaObject = { type: 'object', properties: {}, additionalProperties: false }
  let conflict = false
  ctx.effect(() =>
    ctx.trueNorthWorkflow.registerProvider({
      namespace: 'inbox',
      events: { changed: { payloadSchema: fields } },
      resources: {
        item: {
          nameKey: 'inbox.item',
          search: async () => ({ items: [{ id: owner.id, title: 'Owned item' }], nextOffset: null }),
          resolve: async id => (id === owner.id ? { id, title: 'Owned item' } : null),
        },
      },
      commands: {
        inspect: {
          inputSchema: fields,
          readOnly: true,
          execute: async () =>
            conflict
              ? { status: 'conflict', reason: 'Independent change', actualRevision: '2' }
              : { status: 'applied', output: {} },
        },
      },
      workspaces: { review: { inputSchema: fields, producesCommand: contribution('inspect') } },
    }),
  )
  const created = await ctx.trueNorthWorkflow.createDefinition({
    title: 'Reviewed reminder',
    graph: {
      schemaVersion: 1,
      start: { eventContributionId: contribution('changed') },
      rollbackPolicy: 'confirmThenCompensate',
      nodes: [
        { key: 'review', kind: 'workspace', contributionId: contribution('review') },
        { key: 'inspect', kind: 'command', contributionId: contribution('inspect') },
      ],
      edges: [
        { key: 'start-review', from: 'start', to: 'review' },
        { key: 'review-inspect', from: 'review', to: 'inspect' },
      ],
      bindings: [],
    },
  })
  if (created.status !== 'updated') throw new Error(JSON.stringify(created))
  expect((await ctx.trueNorthWorkflow.publishDefinition(created.value.id, created.value.revision)).status).toBe(
    'updated',
  )
  expect(
    (
      await ctx.trueNorthWorkflow.associate({
        owner,
        definitionId: created.value.id,
        expectedRevision: null,
        versionPolicy: 'latest_published',
        pinnedVersion: null,
        enabled: true,
      })
    ).status,
  ).toBe('updated')
  await ctx.trueNorthWorkflow.emit({
    id: brandString<W.WorkflowEventId>('attention'),
    type: contribution('changed'),
    owners: [owner],
    payload: {},
  })
  await ctx.trueNorthWorkflow.recover()
  const workspace = (await ctx.trueNorthWorkflow.snapshot()).workspaces[0]
  if (!workspace) throw new Error('Expected the actual pending workspace')
  const config = {
    databasePath: join(root, 'inbox.sqlite'),
    maxInboxItems: 80,
    maxTitleLength: 240,
    maxBodyLength: 16384,
    maxKeyLength: 512,
    maxTargetLength: 2048,
    maxInputBytes: 65536,
  }
  const inbox = await ctx.plugin(Notifications, config)
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).unreadCount).toBe(1)
  })
  expect((await ctx.trueNorthNotifications.snapshot()).items[0]).toMatchObject({
    source: 'workflow',
    title: 'Reviewed reminder',
    target: { kind: 'entity', uri: `tn://workflow/workspaces/${encodeURIComponent(workspace.id)}` },
  })
  await inbox.dispose()
  expect((await ctx.trueNorthWorkflow.confirmWorkspace(workspace.id, workspace.revision, {})).status).toBe('applied')
  await ctx.plugin(Notifications, config)
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).unreadCount).toBe(0)
  })
  expect((await ctx.trueNorthNotifications.snapshot()).total).toBe(1)
  conflict = true
  const definition = (await ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.id === created.value.id)
  if (!definition) throw new Error('Expected the actual definition')
  const saved = await ctx.trueNorthWorkflow.saveDefinition(definition.id, definition.revision, { graph: {
    schemaVersion: 1, start: { eventContributionId: contribution('changed') }, rollbackPolicy: 'confirmThenCompensate',
    nodes: [{ key: 'inspect', kind: 'command', contributionId: contribution('inspect') }],
    edges: [{ key: 'start-inspect', from: 'start', to: 'inspect' }], bindings: [],
  } })
  if (saved.status !== 'updated') throw new Error(JSON.stringify(saved))
  expect((await ctx.trueNorthWorkflow.publishDefinition(saved.value.id, saved.value.revision)).status).toBe('updated')
  await ctx.trueNorthWorkflow.emit({
    id: brandString<W.WorkflowEventId>('conflicting-attention'),
    type: contribution('changed'),
    owners: [owner],
    payload: {},
  })
  await ctx.trueNorthWorkflow.recover()
  const ticket = (await ctx.trueNorthWorkflow.snapshot()).tickets[0]
  if (!ticket) throw new Error('Expected a native conflict ticket')
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).items).toContainEqual(
      expect.objectContaining({
        target: { kind: 'entity', uri: `tn://workflow/tickets/${encodeURIComponent(ticket.id)}` },
        readAt: null,
      }),
    )
  })
  expect(
    (
      await ctx.trueNorthWorkflow.resolveConflict({
        ticketId: ticket.id,
        revision: ticket.revision,
        action: 'cancelPlan',
      })
    ).status,
  ).toBe('applied')
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).unreadCount).toBe(0)
  })
})

it('waits for an admitted inbox send before releasing its dependencies and refuses trailing source work', async () => {
  const entered = Promise.withResolvers<undefined>(),
    delivered = Promise.withResolvers<undefined>()
  const states = vi
    .fn()
    .mockResolvedValue([
      {
        key: 'workspace:one',
        pending: true,
        input: { source: 'workflow', dedupeKey: 'workspace:one', title: 'Plan', body: 'review', target: null },
      },
    ])
  const worker = new WorkflowNotificationDelivery(
    {
      states,
      upsert: async () => {
        entered.resolve(undefined)
        await delivered.promise
        return { status: 'stored', id: brandString<NotificationId>('notification') }
      },
      markRead: async () => 0,
      report: (error) => {
        throw error
      },
    },
    1000,
  )
  let closed = false
  try {
    worker.notify()
    await entered.promise
    const close = worker.close().then(() => {
      closed = true
    })
    worker.notify()
    expect(closed).toBe(false)
    delivered.resolve(undefined)
    await close
    expect(closed).toBe(true)
    expect(states).toHaveBeenCalledTimes(1)
  } finally {
    delivered.resolve(undefined)
    await worker.close()
  }
})

it('reconciles a source change that arrives while delivery is in flight and drains before shutdown', async () => {
  const delivered = Promise.withResolvers<undefined>()
  const entered = Promise.withResolvers<undefined>()
  let pending = true
  const input = { source: 'workflow', dedupeKey: 'workspace:one', title: 'Plan', body: 'review', target: null }
  const markRead = vi.fn().mockResolvedValue(1)
  const worker = new WorkflowNotificationDelivery(
    {
      states: async () => [{ key: input.dedupeKey, pending, input }],
      upsert: async () => {
        entered.resolve(undefined)
        await delivered.promise
        return { status: 'stored', id: brandString<NotificationId>('notification') }
      },
      markRead,
      report: (error) => {
        throw error
      },
    },
    1000,
  )
  try {
    worker.notify()
    await entered.promise
    pending = false
    worker.notify()
    delivered.resolve(undefined)
    await vi.waitFor(() => {
      expect(markRead).toHaveBeenCalledExactlyOnceWith('workflow', input.dedupeKey)
    })
    await worker.close()
    worker.notify()
    expect(markRead).toHaveBeenCalledTimes(1)
  } finally {
    delivered.resolve(undefined)
    await worker.close()
  }
})

it('retries failed inbox work from current committed source state and cancels retries on disposal', async () => {
  vi.useFakeTimers()
  const report = vi.fn(),
    markRead = vi.fn().mockResolvedValue(1)
  let pending = true
  const input = { source: 'workflow', dedupeKey: 'ticket:one', title: 'Plan', body: 'write', target: null }
  const upsert = vi.fn().mockRejectedValue(new Error('Inbox temporarily unavailable'))
  const worker = new WorkflowNotificationDelivery(
    { states: async () => [{ key: input.dedupeKey, pending, input }], upsert, markRead, report },
    1000,
  )
  try {
    worker.notify()
    await vi.advanceTimersByTimeAsync(0)
    expect(report).toHaveBeenCalledTimes(1)
    pending = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(markRead).toHaveBeenCalledExactlyOnceWith('workflow', input.dedupeKey)
    expect(upsert).toHaveBeenCalledTimes(1)
    await worker.close()
    worker.notify()
    await vi.runAllTimersAsync()
    expect(markRead).toHaveBeenCalledTimes(1)
  } finally {
    await worker.close()
    vi.useRealTimers()
  }
})
