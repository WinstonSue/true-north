/** Published travel requests bind immutable source fields to receipt-owned downstream writes. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkflowContributionId, WorkflowTemplateContribution } from '@deepseek-ai/dsh-true-north-workflow/types'
const id = (value: string): WorkflowContributionId => brandString<WorkflowContributionId>(value)
const linkBindings = [
  { from: 'nodes.source.output.resourceUri', to: 'nodes.link.input.uri' },
  { from: 'nodes.source.output.expectedRevision', to: 'nodes.link.input.expectedRevision' },
  { from: 'nodes.create.resource.uri', to: 'nodes.link.input.externalUri' },
  { from: 'nodes.create.resource.revision', to: 'nodes.link.input.externalRevision' },
]
/** Dispatch creates one Growth todo and links only the returned receipt to the reviewed action. */
export const actionToTodo: WorkflowTemplateContribution = {
  nameKey: 'trueNorthTravel.actionToTodo',
  descriptionKey: 'trueNorthTravel.actionToTodoDescription',
  graph: {
    schemaVersion: 1,
    start: { eventContributionId: id('travel.actionDispatchRequested') },
    nodes: [
      { key: 'source', kind: 'command', contributionId: id('travel.readDispatchRequest') },
      { key: 'create', kind: 'command', contributionId: id('growth.createTodo') },
      { key: 'link', kind: 'command', contributionId: id('travel.recordExternalLink') },
      { key: 'completion', kind: 'command', contributionId: id('travel.installTodoCompletion') },
    ],
    edges: [
      { key: 'start-source', from: 'start', to: 'source' },
      { key: 'source-create', from: 'source', to: 'create' },
      { key: 'create-link', from: 'create', to: 'link' },
      { key: 'link-completion', from: 'link', to: 'completion' },
    ],
    bindings: [
      { from: 'event.payload.resourceUri', to: 'nodes.source.input.uri' },
      { from: 'event.payload.expectedRevision', to: 'nodes.source.input.expectedRevision' },
      { from: 'nodes.source.output.title', to: 'nodes.create.input.title' },
      { from: 'nodes.source.output.description', to: 'nodes.create.input.description' },
      { from: 'nodes.source.output.dueDate', to: 'nodes.create.input.planDate' },
      { from: 'nodes.source.output.dueTime', to: 'nodes.create.input.planStartTime' },
      ...linkBindings,
      { from: 'nodes.create.resource.uri', to: 'nodes.completion.input.todoUri' },
      { from: 'nodes.link.resource.uri', to: 'nodes.completion.input.actionUri' },
      { from: 'nodes.link.resource.revision', to: 'nodes.completion.input.expectedRevision' },
      { from: 'nodes.source.output.completionDefinitionId', to: 'nodes.completion.input.completionDefinitionId' },
      { from: 'nodes.source.output.completionVersion', to: 'nodes.completion.input.completionVersion' },
    ],
    rollbackPolicy: 'confirmThenCompensate',
  },
}
/** Paid-CNY procurement creates one ledger transaction and links its exact receipt. */
export const purchaseToExpense: WorkflowTemplateContribution = {
  nameKey: 'trueNorthTravel.purchaseToExpense',
  descriptionKey: 'trueNorthTravel.purchaseToExpenseDescription',
  graph: {
    schemaVersion: 1,
    start: { eventContributionId: id('travel.purchasePostingRequested') },
    nodes: [
      { key: 'source', kind: 'command', contributionId: id('travel.readPostingRequest') },
      { key: 'create', kind: 'command', contributionId: id('expense.createTransaction') },
      { key: 'link', kind: 'command', contributionId: id('travel.recordExternalLink') },
    ],
    edges: [
      { key: 'start-source', from: 'start', to: 'source' },
      { key: 'source-create', from: 'source', to: 'create' },
      { key: 'create-link', from: 'create', to: 'link' },
    ],
    bindings: [
      { from: 'event.payload.resourceUri', to: 'nodes.source.input.uri' },
      { from: 'event.payload.expectedRevision', to: 'nodes.source.input.expectedRevision' },
      ...['title', 'amount', 'currency', 'occurredAt'].map(field => ({
        from: `nodes.source.output.${field}`, to: `nodes.create.input.${field}`,
      })),
      ...linkBindings,
    ],
    rollbackPolicy: 'confirmThenCompensate',
  },
}
/** A completed Growth todo updates only the currently linked travel action and supports its exact inverse. */
export const todoToActionCompletion: WorkflowTemplateContribution = {
  nameKey: 'trueNorthTravel.todoToActionCompletion',
  descriptionKey: 'trueNorthTravel.todoToActionCompletionDescription',
  graph: {
    schemaVersion: 1,
    start: { eventContributionId: id('growth.todoCompleted') },
    nodes: [
      { key: 'linked', kind: 'command', contributionId: id('travel.findActionForTodo') },
      { key: 'complete', kind: 'command', contributionId: id('travel.completeActionFromExternal') },
    ],
    edges: [
      { key: 'start-linked', from: 'start', to: 'linked' },
      { key: 'linked-complete', from: 'linked', to: 'complete' },
    ],
    bindings: [
      { from: 'event.payload.entityId', to: 'nodes.linked.input.todoId' },
      { from: 'nodes.linked.output.resourceUri', to: 'nodes.complete.input.uri' },
      { from: 'nodes.linked.output.expectedRevision', to: 'nodes.complete.input.expectedRevision' },
      { from: 'nodes.linked.output.externalUri', to: 'nodes.complete.input.externalUri' },
      { from: 'event.payload.occurredAt', to: 'nodes.complete.input.completedAt' },
    ],
    rollbackPolicy: 'confirmThenCompensate',
  },
}
