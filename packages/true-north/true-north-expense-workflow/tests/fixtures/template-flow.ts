/** Real Growth facts open the native Expense confirmation paired with its single ledger write. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type { GrowthCommandId, GrowthCommand } from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/**
 * Publishable template definitions alone carry no association or write authority.
 * @param ctx - Native Growth, Expense and Workflow services with their actual providers.
 * @returns the automatically imported definition after source metadata recovery.
 */
export async function templateDefinition(ctx: Context): Promise<W.WorkflowDefinition> {
  await ctx.trueNorthWorkflow.recover()
  const snapshot = await ctx.trueNorthWorkflow.snapshot(),
    definition = snapshot.definitions.find(row => row.sourceTemplateKey === 'expense.todoCompleteExpenseConfirm')
  if (!definition || definition.status !== 'published' || definition.currentVersion !== 1)
    throw new Error(
      `The original template must be imported as a published definition: ${JSON.stringify(snapshot.definitions)}`,
    )
  if (
    snapshot.associations.length ||
    snapshot.plans.length ||
    (await ctx.trueNorthExpense.snapshot({})).transactions.length
  )
    throw new Error('Template registration must not associate, execute or write a transaction')
  return definition
}
/** Source command retained unchanged to verify an independent retry produces no second completion fact. */
export interface CompletedTodo {
  command: GrowthCommand
  commandId: GrowthCommandId
}
/**
 * Explicitly associate the template and complete a real todo through the durable Growth outbox.
 * @param ctx - Actual native service composition.
 * @returns the pending ledger review, original completion fields and exact source retry identity.
 */
export async function openTemplateReview(
  ctx: Context,
): Promise<{ workspace: W.WorkflowWorkspace; event: W.WorkflowDomainEvent; completion: CompletedTodo }> {
  const definition = await templateDefinition(ctx)
  const created = await ctx.trueNorthGrowth.execute(
    { kind: 'createTodo', input: { name: 'Review a completed purchase', planDate: '2099-01-01' } },
    brandString<GrowthCommandId>('expense-template-todo-create'),
  )
  if (created.status !== 'applied') throw new Error('Expected an actual Growth todo')
  const todo = (await ctx.trueNorthGrowth.snapshot()).todos.find(row => row.id === created.output.id)
  if (!todo) throw new Error('The real source todo is missing')
  const association = await ctx.trueNorthWorkflow.associate({
    owner: { namespace: 'growth', kind: 'todo', id: brandString<W.WorkflowOwnerResourceId>(todo.id) },
    expectedRevision: null,
    definitionId: definition.id,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
    enabled: true,
  })
  if (association.status !== 'updated') throw new Error('Expected an explicit human-selected association')
  const completion: CompletedTodo = {
    command: {
      kind: 'transition',
      collection: 'todos',
      id: todo.id,
      expectedRevision: todo.revision,
      action: 'complete',
    },
    commandId: brandString<GrowthCommandId>('expense-template-todo-complete'),
  }
  const lifetime = new AbortController(),
    watch = ctx.trueNorthWorkflow.watch(lifetime.signal)[Symbol.asyncIterator]()
  try {
    await watch.next()
    const result = await ctx.trueNorthGrowth.execute(completion.command, completion.commandId)
    if (result.status !== 'applied') throw new Error('Expected an actual completed todo')
    for (;;) {
      const view = await watch.next()
      if (view.done) throw new Error('Workflow observation ended before the expense review opened')
      const workspace = view.value.workspaces.find(row => row.status === 'pending' || row.status === 'open'),
        event = view.value.events.find(row => row.type === 'growth.todoCompleted')
      if (workspace && event) return { workspace, event, completion }
      const plan = view.value.plans[0]
      if (plan && ['conflict', 'blocked_plugin', 'result_unknown', 'partial'].includes(plan.status))
        throw new Error(`The expense template stopped: ${JSON.stringify(view.value.tickets)}`)
    }
  } finally {
    lifetime.abort()
    await watch.return?.()
  }
}
/**
 * Save the values a user reviewed without executing the paired ledger command.
 * @param ctx - Native Workflow owner of the confirmation.
 * @param workspace - Current open confirmation with source title and timestamp.
 * @returns saved review fields with explicit amount and currency, still unapplied.
 */
export async function saveTemplateReview(ctx: Context, workspace: W.WorkflowWorkspace): Promise<W.WorkflowWorkspace> {
  const saved = await ctx.trueNorthWorkflow.saveWorkspace(workspace.id, workspace.revision, {
    ...workspace.state,
    amount: 12.5,
    currency: 'CNY',
    category: 'dining',
  })
  if (saved.status !== 'updated') throw new Error('Expected an editable human review')
  if ((await ctx.trueNorthExpense.snapshot({})).transactions.length)
    throw new Error('Saving fields must not confirm the ledger write')
  return saved.value
}
