/** Expense review templates initiated by completed todos. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkflowContributionId, WorkflowTemplateContribution } from '@deepseek-ai/dsh-true-north-workflow/types'

/** A completed todo supplies only the title and occurrence time of an unsubmitted expense review. */
export const todoCompleteExpenseConfirm: WorkflowTemplateContribution = {
  nameKey: 'trueNorthExpense.workflowTodoCompleteExpense',
  descriptionKey: 'trueNorthExpense.workflowTodoCompleteExpenseDescription',
  graph: {
    schemaVersion: 1,
    start: { eventContributionId: brandString<WorkflowContributionId>('growth.todoCompleted') },
    nodes: [
      {
        key: 'confirm',
        kind: 'workspace',
        contributionId: brandString<WorkflowContributionId>('expense.draftTransaction'),
      },
      {
        key: 'create',
        kind: 'command',
        contributionId: brandString<WorkflowContributionId>('expense.createTransaction'),
      },
    ],
    edges: [
      { key: 'start-confirm', from: 'start', to: 'confirm' },
      { key: 'confirm-create', from: 'confirm', to: 'create' },
    ],
    bindings: [
      { from: 'event.payload.title', to: 'nodes.confirm.input.title' },
      { from: 'event.payload.occurredAt', to: 'nodes.confirm.input.occurredAt' },
      { from: 'nodes.confirm.output', to: 'nodes.create.input' },
    ],
    rollbackPolicy: 'confirmThenCompensate',
  },
}
