/** Native event plans exercise association effects with real admitted attempt contexts. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '../../src/types.ts'

const namespace = 'owned',
  contribution = (name: string) => brandString<W.WorkflowContributionId>(`${namespace}.${name}`)
const commandInput = z
  .object({ definitionId: z.string(), expectedRevision: z.number().nullable(), targetId: z.string() })
  .strict()
/** Exact native context and reviewed input captured by the actual provider. */
export interface AssociationExecution {
  input: W.WorkflowAssociationInput
  context: W.WorkflowCommandContext
  result: W.WorkflowCommandResult
}
/**
 * Mount a reversible business provider that delegates its association effect to Workflow.
 * @param ctx - Actual native service backed by the fixture's isolated SQLite file.
 * @param afterCommit - Optional hard-exit hook after the private receipt commits and before the native attempt settles.
 * @param afterInverseCommit - Optional hard-exit hook at the equivalent inverse settlement window.
 * @returns publication, event-trigger and captured native contexts for exact replay assertions.
 */
export async function mountOwnedAssociations(
  ctx: Context,
  afterCommit?: () => never,
  afterInverseCommit?: () => never,
) {
  const executions = new Map<W.WorkflowPlanId, AssociationExecution>(),
    inverses = new Map<W.WorkflowPlanId, W.WorkflowCommandContext>(),
    inverseSources = new Map<W.WorkflowPlanId, W.WorkflowCommandKey>()
  await ctx.plugin({
    inject: ['trueNorthWorkflow'],
    apply(scope: Context) {
      scope.trueNorthWorkflow.registerProvider({
        namespace,
        resources: {
          record: {
            nameKey: 'test.record',
            async search() {
              return { items: [], nextOffset: null }
            },
            async resolve(id) {
              return { id, title: id }
            },
          },
        },
        events: { changed: { payloadSchema: { type: 'object', properties: {} } } },
        commands: {
          read: {
            readOnly: true,
            inputSchema: { type: 'object', properties: {} },
            async execute() {
              return { status: 'noop', reason: 'alreadyApplied' }
            },
          },
          install: {
            inputSchema: {
              type: 'object',
              properties: {
                definitionId: { type: 'string' },
                expectedRevision: { anyOf: [{ type: 'number' }, { type: 'null' }] },
                targetId: { type: 'string' },
              },
              required: ['definitionId', 'expectedRevision', 'targetId'],
              additionalProperties: false,
            },
            compensate: contribution('remove'),
            async execute(input, context) {
              const parsed = commandInput.parse(input)
              const exact: W.WorkflowAssociationInput = {
                owner: { namespace, kind: 'record', id: brandString<W.WorkflowOwnerResourceId>(parsed.targetId) },
                definitionId: brandString<W.WorkflowDefinitionId>(parsed.definitionId),
                expectedRevision: parsed.expectedRevision,
                versionPolicy: 'pinned',
                pinnedVersion: 1,
                enabled: true,
              }
              const result = await scope.trueNorthWorkflow.associateOwned(exact, context)
              if (context.planId) executions.set(context.planId, { input: exact, context, result })
              if (result.status === 'applied') afterCommit?.()
              return result
            },
          },
          remove: {
            inputSchema: {
              type: 'object',
              properties: { uri: { type: 'string' }, expectedRevision: { type: 'string' } },
              required: ['uri', 'expectedRevision'],
              additionalProperties: false,
            },
            async execute(_input, context) {
              if (!context.planId || !context.nodeKey) throw new Error('Expected a real inverse owner')
              const node = (await scope.trueNorthWorkflow.snapshot()).nodes.find(
                row => row.planId === context.planId && row.nodeKey === context.nodeKey,
              )
              const { sourceKey } = z.object({ sourceKey: z.string() }).parse(node?.output)
              inverses.set(context.planId, context)
              const result = await scope.trueNorthWorkflow.reverseAssociationOwned(
                inverseSources.get(context.planId) ?? brandString<W.WorkflowCommandKey>(sourceKey),
                context,
              )
              if (result.status === 'applied') afterInverseCommit?.()
              return result
            },
          },
        },
      })
    },
  })
  async function publish(title: string, kind: 'read' | 'install', config: W.WorkflowFields) {
    const saved = await ctx.trueNorthWorkflow.createDefinition({
      title,
      graph: {
        schemaVersion: 1,
        start: { eventContributionId: contribution('changed') },
        nodes: [{ key: kind, kind: 'command', contributionId: contribution(kind), config }],
        edges: [{ key: 'start-node', from: 'start', to: kind }],
        bindings: [],
        rollbackPolicy: 'confirmThenCompensate',
      },
    })
    if (saved.status !== 'updated') throw new Error(JSON.stringify(saved))
    const published = await ctx.trueNorthWorkflow.publishDefinition(saved.value.id, saved.value.revision)
    if (published.status !== 'updated') throw new Error(JSON.stringify(published))
    return saved.value.id
  }
  const existing = (await ctx.trueNorthWorkflow.snapshot()).definitions.find(
    row => row.title === 'Owned association target',
  )
  const target = existing?.id ?? (await publish('Owned association target', 'read', {}))
  const input = (expectedRevision: number | null = null, targetId = 'target'): W.WorkflowAssociationInput => ({
    owner: { namespace, kind: 'record', id: brandString<W.WorkflowOwnerResourceId>(targetId) },
    expectedRevision,
    definitionId: target,
    versionPolicy: 'pinned',
    pinnedVersion: 1,
    enabled: true,
  })
  const trigger = async (expectedRevision: number | null = null, targetId = 'target') => {
    const identity = randomUUID(),
      definition = await publish(`Owned run ${identity}`, 'install', {
        definitionId: target,
        expectedRevision,
        targetId,
      })
    const owner: W.WorkflowResourceOwner = {
      namespace,
      kind: 'record',
      id: brandString<W.WorkflowOwnerResourceId>(`runner-${identity}`),
    }
    const associated = await ctx.trueNorthWorkflow.associate({
      owner,
      expectedRevision: null,
      definitionId: definition,
      versionPolicy: 'pinned',
      pinnedVersion: 1,
      enabled: true,
    })
    if (associated.status !== 'updated') throw new Error(JSON.stringify(associated))
    const eventId = brandString<W.WorkflowEventId>(identity)
    await ctx.trueNorthWorkflow.emit({ id: eventId, type: contribution('changed'), owners: [owner], payload: {} })
    await ctx.trueNorthWorkflow.recover()
    const lifetime = new AbortController()
    const watcher = ctx.trueNorthWorkflow.watch(lifetime.signal)[Symbol.asyncIterator]()
    try {
      for (;;) {
        const view = await watcher.next()
        if (view.done) throw new Error('Native plan observation ended before settlement')
        const plan = view.value.plans.find(
          row => row.origin.kind === 'event' && row.origin.triggerEventId === eventId,
        )
        if (plan && plan.status !== 'running') return { plan, execution: executions.get(plan.id) }
      }
    } finally {
      lifetime.abort()
      await watcher.return?.()
    }
  }
  return { target, input, trigger, executions, inverses, inverseSources }
}
