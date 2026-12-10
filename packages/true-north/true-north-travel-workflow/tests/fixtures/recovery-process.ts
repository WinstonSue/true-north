/** Real Loader processes stop after domain commits while their native attempts are still running. */
import { writeSync } from 'node:fs'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import { travelInput } from './travel-data.ts'
import { waitForTravelPlan } from './travel-flow.ts'

const [config, stage] = process.argv.slice(2)
if (!config || !stage || !['dispatch', 'complete', 'rollback'].includes(stage)) throw new Error('Expected Travel recovery configuration and stage')
const ctx = await boot('true-north-travel-recovery-fixture', config)
const key = (value: string): T.TravelCommandId => brandString<T.TravelCommandId>(value)
async function report(checkpoint: string): Promise<void> {
  const workflow = await ctx.trueNorthWorkflow.snapshot(), travel = (await ctx.trueNorthTravel.snapshot()).trips[0]
  const todos = (await ctx.trueNorthGrowth.snapshot()).todos, ledger = (await ctx.trueNorthExpense.snapshot({})).transactions
  writeSync(1, 'TRAVEL_RECOVERY:' + JSON.stringify({ stage, checkpoint, todos: todos.length, ledger: ledger.length,
    dispatch: workflow.plans.find((plan) => {
      const origin = plan.origin
      return origin.kind === 'event' && workflow.events.some(event =>
        event.id === origin.triggerEventId && event.type === 'travel.actionDispatchRequested')
    })?.status,
    completion: workflow.plans.find((plan) => {
      const origin = plan.origin
      return origin.kind === 'event' && workflow.events.some(event =>
        event.id === origin.triggerEventId && event.type === 'growth.todoCompleted')
    })?.status ?? null,
    action: travel?.actions[0]?.status, activity: travel?.activities[0]?.status,
    linked: !!travel?.actions[0]?.externalUri, routing: workflow.associations.some(row => row.owner.namespace === 'growth' && row.enabled),
    requests: workflow.events.filter(event => ['travel.actionDispatchRequested', 'travel.purchasePostingRequested'].includes(event.type)).length,
    frozen: !!travel?.actions[0]?.dispatchSnapshot && !!travel.purchases[0]?.postingSnapshot,
  }) + '\n')
}
try {
  await ctx.trueNorthWorkflow.recover()
  if (stage === 'dispatch') {
    const created = await ctx.trueNorthTravel.execute({ kind: 'createTrip', input: travelInput }, key('process-trip'))
    if (created.status !== 'applied') throw new Error('Expected fresh Travel data')
    const trip = (await ctx.trueNorthTravel.snapshot()).trips[0], action = trip?.actions[0], purchase = trip?.purchases[0]
    if (!trip || !action || !purchase) throw new Error('Expected complete itinerary fixture')
    const paid = await ctx.trueNorthTravel.execute({ kind: 'updatePurchase', id: purchase.id, expectedRevision: purchase.revision,
      input: { kind: purchase.kind, title: purchase.title, amount: purchase.amount, currency: purchase.currency,
        occurredAt: purchase.occurredAt, paymentStatus: 'paid' },
    }, key('process-paid'))
    if (paid.status !== 'applied') throw new Error('Expected explicit payment confirmation')
    const definitions = (await ctx.trueNorthWorkflow.snapshot()).definitions
    for (const [local, kind, id] of [['actionToTodo', 'action', action.id], ['purchaseToExpense', 'purchase', purchase.id]] as const) {
      const definition = definitions.find(row => row.sourceTemplateKey === `travel.${local}` && row.status === 'published')
      if (!definition?.currentVersion) throw new Error(`Expected published ${local}`)
      const result = await ctx.trueNorthWorkflow.associate({ owner: { namespace: 'travel', kind, id: brandString<W.WorkflowOwnerResourceId>(id) },
        expectedRevision: null, definitionId: definition.id, versionPolicy: 'pinned', pinnedVersion: definition.currentVersion, enabled: true })
      if (result.status !== 'updated') throw new Error('Expected explicit source association')
    }
    const posting = await ctx.trueNorthTravel.execute({ kind: 'requestPurchasePosting', id: purchase.id,
      expectedRevision: paid.resource.revision }, key('process-posting'))
    if (posting.status !== 'applied') throw new Error('Expected posting request')
    await waitForTravelPlan(ctx, 'travel.purchasePostingRequested', 'completed')
    const associate = ctx.trueNorthWorkflow.associateOwned.bind(ctx.trueNorthWorkflow)
    ctx.trueNorthWorkflow.associateOwned = async (input, context) => {
      const result = await associate(input, context)
      if (result.status === 'applied') {
        const state = (await ctx.trueNorthWorkflow.snapshot()).nodes.find(row =>
          row.planId === context.planId && row.nodeKey === context.nodeKey)
        if (state?.status !== 'running') throw new Error('The association checkpoint must precede native attempt settlement')
        await report('association-committed-attempt-running')
        process.exit(0)
      }
      return result
    }
    await ctx.trueNorthTravel.execute({ kind: 'requestActionDispatch', id: action.id, expectedRevision: action.revision }, key('process-dispatch'))
    await waitForTravelPlan(ctx, 'travel.actionDispatchRequested', 'completed')
    throw new Error('The association hard-exit checkpoint was not reached')
  }
  await waitForTravelPlan(ctx, 'travel.actionDispatchRequested', 'completed')
  if (stage === 'complete') {
    const execute = ctx.trueNorthTravel.execute.bind(ctx.trueNorthTravel)
    ctx.trueNorthTravel.execute = async (command, id) => {
      const result = await execute(command, id)
      if (command.kind === 'completeActionFromExternal' && result.status === 'applied') {
        const workflow = await ctx.trueNorthWorkflow.snapshot()
        if (!workflow.nodes.some(row => row.status === 'running' && row.input?.externalUri === command.externalUri))
          throw new Error('The Travel checkpoint must precede native completion attempt settlement')
        await report('travel-completion-committed-attempt-running')
        process.exit(0)
      }
      return result
    }
    const todo = (await ctx.trueNorthGrowth.snapshot()).todos[0]
    if (!todo) throw new Error('Recovered dispatch must retain exactly one todo')
    const result = await ctx.trueNorthGrowth.execute({ kind: 'transition', collection: 'todos', id: todo.id,
      expectedRevision: todo.revision, action: 'complete' }, brandString<GrowthCommandId>('process-complete-todo'))
    if (result.status !== 'applied') throw new Error('Expected real Growth completion')
    await waitForTravelPlan(ctx, 'growth.todoCompleted', 'completed')
    throw new Error('The Travel completion hard-exit checkpoint was not reached')
  }
  const completion = await waitForTravelPlan(ctx, 'growth.todoCompleted', 'completed')
  if ((await ctx.trueNorthWorkflow.rollback(completion.id, completion.revision, true)).status !== 'applied')
    throw new Error('Expected receipt-owned completion compensation')
  const dispatch = await waitForTravelPlan(ctx, 'travel.actionDispatchRequested', 'completed')
  let result = await ctx.trueNorthWorkflow.rollback(dispatch.id, dispatch.revision, true), reviewed = 0
  while (result.status === 'conflict') {
    const snapshot = await ctx.trueNorthWorkflow.snapshot(), ticket = snapshot.tickets.find(row => row.planId === dispatch.id && row.status === 'open')
    if (!ticket || ticket.result.status !== 'conflict' || !ticket.result.actualRevision || reviewed >= 2)
      throw new Error('Expected the explicit Travel and Growth revisions changed by the completed work')
    result = await ctx.trueNorthWorkflow.resolveConflict({ ticketId: ticket.id, revision: ticket.revision,
      action: 'retryWithRevision', expectedRevision: ticket.result.actualRevision })
    reviewed++
  }
  if (result.status !== 'applied' || reviewed !== 2) throw new Error(`Expected reviewed creation compensation: ${JSON.stringify(result)}`)
  const posting = await waitForTravelPlan(ctx, 'travel.purchasePostingRequested', 'completed')
  if ((await ctx.trueNorthWorkflow.rollback(posting.id, posting.revision, true)).status !== 'applied')
    throw new Error('Expected receipt-owned ledger compensation')
  await report('reviewed-compensation-finished')
} finally { await ctx.fiber.dispose() }
