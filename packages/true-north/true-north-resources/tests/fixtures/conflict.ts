/** A real native Workflow ticket retains the first observed Library resource version. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/**
 * Publish, associate and trigger a read step whose recorded conflict refers to the actual source URI.
 * @param ctx - Native Workflow service backed by the test's isolated database.
 * @param uri - Current source bookmark at revision one.
 * @returns the original durable ticket; no resource mutation is attempted by the step.
 */
export async function openResourceConflict(ctx: Context, uri: string): Promise<W.WorkflowConflictTicket> {
  const contribution = (id: string) => brandString<W.WorkflowContributionId>(`resource-test.${id}`)
  const owner: W.WorkflowResourceOwner = {
    namespace: 'resource-test',
    kind: 'record',
    id: brandString<W.WorkflowOwnerResourceId>('one'),
  }
  await ctx.plugin({
    inject: ['trueNorthWorkflow'],
    apply(scope: Context) {
      scope.trueNorthWorkflow.registerProvider({
        namespace: 'resource-test',
        resources: {
          record: {
            nameKey: 'test.record',
            async search() {
              return { items: [{ id: owner.id, title: 'Record' }], nextOffset: null }
            },
            async resolve(id) {
              return { id, title: 'Record' }
            },
          },
        },
        events: { changed: { payloadSchema: { type: 'object', properties: {} } } },
        commands: {
          inspect: {
            readOnly: true,
            inputSchema: { type: 'object', properties: {} },
            async execute() {
              return {
                status: 'conflict',
                reason: 'Original conflict',
                expectedRevision: '0',
                actualRevision: '1',
                resource: { uri, revision: '1' },
                current: { title: 'At conflict' },
              }
            },
          },
        },
      })
    },
  })
  const definition = await ctx.trueNorthWorkflow.createDefinition({
    title: 'Real conflict',
    graph: {
      schemaVersion: 1,
      start: { eventContributionId: contribution('changed') },
      nodes: [{ key: 'read', kind: 'command', contributionId: contribution('inspect') }],
      edges: [{ key: 'start-read', from: 'start', to: 'read' }],
      bindings: [],
      rollbackPolicy: 'confirmThenCompensate',
    },
  })
  if (definition.status !== 'updated') throw new Error('Expected an actual native definition')
  const published = await ctx.trueNorthWorkflow.publishDefinition(definition.value.id, definition.value.revision)
  if (published.status !== 'updated') throw new Error('Expected a published native definition')
  const associated = await ctx.trueNorthWorkflow.associate({
    owner,
    expectedRevision: null,
    definitionId: definition.value.id,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
    enabled: true,
  })
  if (associated.status !== 'updated') throw new Error('Expected an explicit resource association')
  await ctx.trueNorthWorkflow.emit({
    id: brandString<W.WorkflowEventId>('resource-fact'),
    type: contribution('changed'),
    owners: [owner],
    payload: {},
  })
  await ctx.trueNorthWorkflow.recover()
  const ticket = (await ctx.trueNorthWorkflow.snapshot()).tickets[0]
  if (!ticket || ticket.status !== 'open') throw new Error('Expected an actual open resource conflict')
  return ticket
}
