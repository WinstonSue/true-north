/** Observe actual native graph settlement without sleeping or polling a mock outcome. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
/**
 * Wait for a source event's real native plan to reach the selected terminal state.
 * @param ctx - Native Workflow owner.
 * @param eventType - Qualified source event contribution.
 * @param status - Required settlement.
 * @returns the exact persisted plan; unexpected terminal states are errors.
 */
export async function waitForTravelPlan(ctx: Context, eventType: string, status: W.WorkflowPlanStatus): Promise<W.WorkflowPlan> {
  const lifetime = new AbortController(), stream = ctx.trueNorthWorkflow.watch(lifetime.signal)[Symbol.asyncIterator]()
  try {
    for (;;) {
      const next = await stream.next()
      if (next.done) throw new Error('Workflow closed before its expected plan settled')
      const snapshot = next.value, event = snapshot.events.find(row => row.type === eventType)
      const found = snapshot.plans.find(row => row.origin.kind === 'event' && row.origin.triggerEventId === event?.id)
      if (found?.status === status) return found
      if (found && !['running', 'awaiting_interaction'].includes(found.status)) throw new Error(JSON.stringify({
        status: found.status, nodes: snapshot.nodes.filter(row => row.planId === found.id), tickets: snapshot.tickets,
      }))
    }
  } finally { lifetime.abort(); await stream.return?.() }
}
