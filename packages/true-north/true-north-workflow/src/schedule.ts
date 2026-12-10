/** Business-owned adapter from generic Schedule invocations to fixed published plans. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-schedule'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { TrueNorthWorkflow } from './index.ts'
import type * as W from './types.ts'

const selectionSchema = z.object({
  definitionId: z.string().min(1).transform(value => brandString<W.WorkflowDefinitionId>(value)),
  definitionVersion: z.number().int().positive(),
}).strict()

/**
 * Register the time-trigger catalog and its deterministic execution adapter.
 * @param ctx - Scope whose dependencies outlive admitted executor callbacks.
 * @param workflow - Native published-plan owner.
 */
export function registerWorkflowSchedule(ctx: Context, workflow: TrueNorthWorkflow): void {
  ctx.effect(() => workflow.registerProvider({ namespace: 'schedule', events: {
    due: { nameKey: 'trueNorthWorkflow.scheduledStart', descriptionKey: 'trueNorthWorkflow.scheduledStartHelp',
      payloadSchema: { type: 'object', additionalProperties: false,
        properties: { taskId: { type: 'string' }, occurrenceId: { type: 'string' }, scheduledAt: { type: 'string' } },
        required: ['taskId', 'occurrenceId', 'scheduledAt'] } },
  } }), 'workflow: time trigger metadata')
  ctx.effect(() => ctx.schedule.registerExecutor('true-north-workflow', {
    resolve: async (payload, signal) => {
      const parsed = selectionSchema.safeParse(payload)
      if (!parsed.success) throw new RemoteError('business-workflow/invalid-input', 'Choose a published workflow version', {
        issues: ['definitionVersion'],
      })
      const version = (await workflow.publishedVersions(parsed.data.definitionId))
        .find(value => value.version === parsed.data.definitionVersion)
      signal.throwIfAborted()
      if (!version || version.graph.start.eventContributionId !== 'schedule.due')
        throw new RemoteError('business-workflow/invalid-input', 'Choose a published workflow with a time trigger', { issues: ['definitionVersion'] })
      return parsed.data
    },
    execute: async (invocation, signal) => {
      const selected = selectionSchema.parse(invocation.execution.payload)
      signal.throwIfAborted()
      const plan = await workflow.startScheduled({ ...selected,
        taskId: brandString<W.WorkflowScheduleTaskId>(invocation.taskId),
        occurrenceId: brandString<W.WorkflowOccurrenceId>(invocation.id), scheduledAt: invocation.scheduledAt,
      })
      return { reference: `tn://workflow/plans/${plan.id}` }
    },
  }), 'workflow: scheduled plan admission')
}
