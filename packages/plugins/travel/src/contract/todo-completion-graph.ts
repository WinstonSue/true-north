import type { WorkflowDefinitionGraph } from '@true-north/plugin-contract';

export const TODO_COMPLETION_TEMPLATE = 'travel.todoCompletionSync';

export const todoCompletionGraph: WorkflowDefinitionGraph = {
  schemaVersion: 1,
  start: { eventContributionId: 'growth.todoCompleted' },
  nodes: [{ key: 'sync', kind: 'command', contributionId: 'travel.completeActionFromTodo' }],
  edges: [{ key: 'e1', from: 'start', to: 'sync' }],
  bindings: [
    { from: 'event.payload.todoId', to: 'sync.input.todoId' },
    { from: 'event.payload.occurredAt', to: 'sync.input.completedAt' },
  ],
  rollbackPolicy: 'confirmThenCompensate',
};
