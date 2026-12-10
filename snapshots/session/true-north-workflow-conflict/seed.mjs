/** A real published Workflow conflicts with Growth CAS before the resource changes again. */
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { mock } from 'node:test'

export const name = 'workflow-conflict-seed'
export const inject = ['trueNorthGrowth', 'trueNorthWorkflow', 'workflowSnapshotClock']

function updated(result, operation) {
  if (result.status !== 'updated') throw new Error(`${operation}: ${JSON.stringify(result)}`)
  return result.value
}

/** Stable external database IDs; startup is drained and no Agent exists while this scope owns crypto. */
async function withSeedIdentities(operation) {
  let allocated = 0
  const entropy = mock.method(crypto, 'randomUUID', () => {
    if (++allocated > 6) throw new Error('Unexpected UUID consumer during the isolated six-allocation seed.')
    return `00000000-0000-4000-8000-${allocated.toString(16).padStart(12, '0')}`
  })
  syncBuiltinESMExports()
  try {
    const result = await operation()
    if (allocated !== 6) throw new Error('The seed must allocate its todo, definition, association, plan, attempt and ticket independently.')
    return result
  } finally {
    entropy.mock.restore()
    syncBuiltinESMExports()
  }
}

/** Register only an external trigger; every command and resource belongs to the real Growth provider. */
export function apply(ctx) {
  ctx.effect(() => ctx.trueNorthWorkflow.registerProvider({
    namespace: 'recording',
    events: { changed: { payloadSchema: { type: 'object', properties: {}, additionalProperties: false } } },
  }))
  ctx.provide('workflowConflictSeed', {
    async create() {
      await ctx.trueNorthWorkflow.recover()
      return withSeedIdentities(async () => {
        const created = await ctx.trueNorthGrowth.execute({ kind: 'createTodo', input: { name: 'Before conflict', planDate: '2026-11-20' } }, 'recording-conflict-create')
        if (!('output' in created)) throw new Error('The source todo must commit through the real Growth executor.')
        const id = created.output.id
        const uri = `tn://growth/todos/${id}`
        const owner = { namespace: 'growth', kind: 'todo', id }
        const changed = await ctx.trueNorthGrowth.execute({ kind: 'updateTodo', id, expectedRevision: 1, input: { name: 'At conflict' } }, 'recording-conflict-before')
        if (!('output' in changed)) throw new Error('The original command must become stale before Workflow runs.')
        const definition = updated(await ctx.trueNorthWorkflow.createDefinition({ title: 'Recorded conflict workflow', graph: {
          schemaVersion: 1,
          start: { eventContributionId: 'recording.changed' },
          rollbackPolicy: 'confirmThenCompensate',
          nodes: [{ key: 'complete', kind: 'command', contributionId: 'growth.completeTodo', config: { uri, expectedRevision: '1' } }],
          edges: [{ key: 'start-complete', from: 'start', to: 'complete' }],
          bindings: [],
        } }), 'Create definition')
        updated(await ctx.trueNorthWorkflow.publishDefinition(definition.id, definition.revision), 'Publish definition')
        updated(await ctx.trueNorthWorkflow.associate({ owner, expectedRevision: null, definitionId: definition.id, versionPolicy: 'latest_published', pinnedVersion: null, enabled: true }), 'Associate resource')
        await ctx.trueNorthWorkflow.emit({ id: 'recording-conflict-once', type: 'recording.changed', owners: [owner], payload: {} })
        await ctx.trueNorthWorkflow.recover()
        const snapshot = await ctx.trueNorthWorkflow.snapshot()
        const ticket = snapshot.tickets.find(value => value.status === 'open')
        if (!ticket || ticket.result.status !== 'conflict' || ticket.result.expectedRevision !== '1' || ticket.result.actualRevision !== '2')
          throw new Error('The actual completeTodo CAS must create the recorded 1-to-2 conflict evidence.')
        const current = await ctx.trueNorthGrowth.execute({ kind: 'updateTodo', id, expectedRevision: 2, input: { name: 'Current value' } }, 'recording-conflict-after')
        if (!('output' in current) || current.resource.revision !== 3) throw new Error('The live resource must change after ticket evidence was persisted.')
        return { id, uri, ticket, originalPlans: snapshot.plans }
      })
    },
  })
}
