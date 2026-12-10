/** External read fixture; native Workflow owns publication, delivery and conflict persistence. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/**
 * Mount one external read and return a real published-workflow trigger.
 * @param ctx - Native Workflow owner.
 * @param execute - External read result controlled by the test.
 * @returns an initializer; repeated process stages reuse the persisted ticket instead.
 */
export function mountConflictFixture(
  ctx: Context,
  execute: () => Promise<W.WorkflowCommandResult>,
): () => Promise<W.WorkflowConflictTicket> {
  const owner: W.WorkflowResourceOwner = {
    namespace: 'test',
    kind: 'record',
    id: brandString<W.WorkflowOwnerResourceId>('first'),
  }
  const contribution = (name: string) => brandString<W.WorkflowContributionId>(`test.${name}`)
  ctx.effect(() =>
    ctx.trueNorthWorkflow.registerProvider({
      namespace: 'test',
      resources: {
        record: {
          nameKey: 'test.record',
          async search() {
            return { items: [{ id: owner.id, title: 'Record' }], nextOffset: null }
          },
          async resolve(id) {
            return id === owner.id ? { id, title: 'Record' } : null
          },
        },
      },
      events: { changed: { payloadSchema: { type: 'object', properties: {} } } },
      commands: { inspect: { readOnly: true, inputSchema: { type: 'object', properties: {} }, execute } },
    }),
  )
  return async () => {
    const definition = await ctx.trueNorthWorkflow.createDefinition({
      title: 'Conflict fixture',
      graph: {
        schemaVersion: 1,
        start: { eventContributionId: contribution('changed') },
        rollbackPolicy: 'confirmThenCompensate',
        nodes: [{ key: 'inspect', kind: 'command', contributionId: contribution('inspect'), config: {} }],
        edges: [{ key: 'start-inspect', from: 'start', to: 'inspect' }],
        bindings: [],
      },
    })
    if (definition.status !== 'updated') throw new Error(JSON.stringify(definition))
    const published = await ctx.trueNorthWorkflow.publishDefinition(definition.value.id, definition.value.revision)
    if (published.status !== 'updated') throw new Error(JSON.stringify(published))
    const association = await ctx.trueNorthWorkflow.associate({
      owner,
      expectedRevision: null,
      definitionId: definition.value.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    })
    if (association.status !== 'updated') throw new Error(JSON.stringify(association))
    await ctx.trueNorthWorkflow.emit({
      id: brandString<W.WorkflowEventId>('changed-once'),
      type: contribution('changed'),
      owners: [owner],
      payload: {},
    })
    await ctx.trueNorthWorkflow.recover()
    const ticket = (await ctx.trueNorthWorkflow.snapshot()).tickets[0]
    if (!ticket || ticket.status !== 'open') throw new Error('The fixture did not produce an open conflict')
    return ticket
  }
}
