/** Native Workflow receipts own automatic completion routing for todos created by a travel graph. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import type TrueNorthWorkflow from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/** Atomic association operations belong to the native Workflow storage owner. */
export interface CompletionAssociationPorts {
  snapshot: TrueNorthWorkflow['snapshot']
  commandOrigin: TrueNorthWorkflow['commandOrigin']
  /**
   * Commit the association and its command receipt together.
   * @param input - Frozen target, publication and reviewed prior revision.
   * @param context - Native plan, node and stable command identity.
   * @returns a receipt-owned association or an explicit no-write decision.
   */
  associateOwned(input: Parameters<TrueNorthWorkflow['associate']>[0], context: W.WorkflowCommandContext): Promise<W.WorkflowCommandResult>
  /**
   * Restore only the association revision owned by the original command.
   * @param sourceKey - Stable identity from the forward node's persisted output.
   * @param context - Native compensating plan and node identity.
   * @returns a reversed association or a visible conflict retaining unrelated edits.
   */
  reverseAssociationOwned(sourceKey: W.WorkflowCommandKey, context: W.WorkflowCommandContext): Promise<W.WorkflowCommandResult>
}
const title = (value: string): string => `trueNorthTravel.${value}`
const install = z.object({
  todoUri: z.string().regex(/^tn:\/\/growth\/todos\/[^/?#]+$/u),
  actionUri: z.string().regex(/^tn:\/\/travel\/actions\/[^/?#]+$/u),
  expectedRevision: z.string().regex(/^[1-9]\d*$/u), completionDefinitionId: z.string().min(1),
  completionVersion: z.number().int().positive(),
}).strict()
const inverse = z.object({ uri: z.string().min(1), expectedRevision: z.string().regex(/^[1-9]\d*$/u) }).strict()
function record(value: W.WorkflowNodeState['output']): Record<string, W.WorkflowNodeState['output']> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}
const property = (label: string): W.JsonSchemaObject => ({ type: 'string', title: title(label) })
const outputSchema: W.JsonSchemaObject = { type: 'object', properties: {
  associationId: property('completionWorkflow'), associationRevision: property('revision'), sourceKey: property('resource'),
}, additionalProperties: false }
/**
 * Build lifecycle-owned association commands without performing cross-domain SQLite writes.
 * @param ports - Atomic Workflow association owner and immutable plan readers.
 * @returns forward and inverse contributions for the dispatch graph.
 */
export function completionAssociationCommands(ports: CompletionAssociationPorts): NonNullable<W.WorkflowProvider['commands']> {
  const rejected = (): W.WorkflowCommandResult => ({ status: 'rejected', code: 'precondition', reason: title('associationReceiptRequired') })
  return {
    installTodoCompletion: {
      nameKey: title('installTodoCompletion'), descriptionKey: title('installTodoCompletionDescription'),
      compensate: brandString<W.WorkflowContributionId>('travel.removeTodoCompletion'),
      inputSchema: { type: 'object', properties: {
        todoUri: property('externalUri'), actionUri: property('resource'), expectedRevision: property('revision'),
        completionDefinitionId: property('completionWorkflow'), completionVersion: { type: 'integer', minimum: 1, title: title('revision') },
      }, required: ['todoUri', 'actionUri', 'expectedRevision', 'completionDefinitionId', 'completionVersion'], additionalProperties: false },
      outputSchema,
      async execute(input, context) {
        const parsed = install.safeParse(input)
        if (!parsed.success || !context.planId || !context.nodeKey) return rejected()
        context.signal.throwIfAborted()
        const snapshot = await ports.snapshot(), value = parsed.data
        context.signal.throwIfAborted()
        const plan = snapshot.plans.find(row => row.id === context.planId)
        if (!plan) return rejected()
        const nodes = snapshot.nodes.filter(row => row.planId === plan.id && row.status === 'applied')
        const contribution = (node: W.WorkflowNodeState): string | null => {
          const definition = plan.graph.nodes.find(row => row.key === node.nodeKey)
          return definition?.kind === 'command' ? definition.contributionId : null
        }
        const created = nodes.find(row => contribution(row) === 'growth.createTodo' && row.resource?.uri === value.todoUri)
        const linked = nodes.find(row => contribution(row) === 'travel.recordExternalLink'
          && row.resource?.uri === value.actionUri && row.resource.revision === value.expectedRevision
          && record(row.output)?.externalUri === value.todoUri && record(row.output)?.effectApplied === true)
        const receipt = created && record(created.output)?.receiptId
        if (!created || !linked || typeof receipt !== 'string') return rejected()
        const origin = await ports.commandOrigin(brandString<W.WorkflowCommandKey>(receipt))
        context.signal.throwIfAborted()
        if (origin?.planId !== plan.id || origin.commandId !== 'growth.createTodo') return rejected()
        const encodedId = value.todoUri.slice('tn://growth/todos/'.length)
        let todoId: string
        try { todoId = decodeURIComponent(encodedId) } catch (_error) { return rejected() }
        if (encodeURIComponent(todoId) !== encodedId) return rejected()
        return ports.associateOwned({
          owner: { namespace: 'growth', kind: 'todo', id: brandString<W.WorkflowOwnerResourceId>(todoId) },
          expectedRevision: null, definitionId: brandString<W.WorkflowDefinitionId>(value.completionDefinitionId),
          versionPolicy: 'pinned', pinnedVersion: value.completionVersion, enabled: true,
        }, context)
      },
    },
    removeTodoCompletion: {
      nameKey: title('removeTodoCompletion'), inputSchema: { type: 'object', properties: {
        uri: property('resource'), expectedRevision: property('revision'),
      }, required: ['uri', 'expectedRevision'], additionalProperties: false }, outputSchema,
      async execute(input, context) {
        if (!inverse.safeParse(input).success || !context.planId || !context.nodeKey) return rejected()
        context.signal.throwIfAborted()
        const snapshot = await ports.snapshot()
        context.signal.throwIfAborted()
        const state = snapshot.nodes.find(row => row.planId === context.planId && row.nodeKey === context.nodeKey)
        const sourceKey = state && record(state.output)?.sourceKey
        if (typeof sourceKey !== 'string') return rejected()
        return ports.reverseAssociationOwned(brandString<W.WorkflowCommandKey>(sourceKey), context)
      },
    },
  }
}
