/** Native Growth Workflow capabilities and lifecycle-owned durable fact delivery. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import { createGrowthWorkflowProvider } from './provider.ts'
import { GrowthWorkflowRelay } from './relay.ts'

export const name = 'true-north-growth-workflow'
export const inject = ['trueNorthGrowth', 'trueNorthWorkflow']

/** Deployment choices for missing-date resolution and durable event retry pacing. */
export interface Config {
  /** Calendar timezone for Workflow commands that omit their planned date. */
  timeZone: string
  /** Retry delay for facts retained after an unsuccessful Workflow delivery. */
  retryDelayMs: number
}
export const Config: schema<Config> = schema.object({
  timeZone: schema.string().default('Asia/Shanghai'),
  retryDelayMs: schema.number().min(1).step(1).default(1000),
})

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Pending Growth facts are retained until Workflow accepts them durably. */
    'growth/workflow-delivery': Record<string, never>
    /** The configured calendar timezone cannot resolve a missing planned date. */
    'growth/workflow-configuration': Record<string, never>
  }
}

/**
 * Register reversible Growth actions and recover pending facts without a second domain store.
 * @param ctx - Lifecycle owner of both native services and their contribution registration.
 * @param config - Validated deployment timezone and continuing-delivery retry pacing.
 */
export function apply(ctx: Context, config: Config): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.timeZone }).format()
  } catch (error) {
    throw new RemoteError(
      'growth/workflow-configuration',
      'Set a supported Growth Workflow calendar timezone.',
      {},
      { cause: error },
    )
  }
  ctx.effect(
    () =>
      ctx.trueNorthWorkflow.registerProvider(
        createGrowthWorkflowProvider({ growth: ctx.trueNorthGrowth, workflow: ctx.trueNorthWorkflow }, config.timeZone),
      ),
    'Growth Workflow capabilities',
  )
  ctx.effect(() => {
    const relay = new GrowthWorkflowRelay(
      {
        pending: () => ctx.trueNorthGrowth.pendingEvents(),
        acknowledge: ids => ctx.trueNorthGrowth.acknowledgeEvents(ids),
        origin: key => ctx.trueNorthWorkflow.commandOrigin(key),
        emit: fact => ctx.trueNorthWorkflow.emit(fact),
        report: (error) => {
          ctx.logger.error(
            new RemoteError(
              'growth/workflow-delivery',
              'Growth event delivery is paused; committed facts remain stored and will be retried.',
              {},
              { cause: error },
            ),
          )
        },
      },
      config.retryDelayMs,
    )
    const unobserve = ctx.trueNorthGrowth.observeChanges(() => {
      relay.notify()
    })
    relay.start()
    return async () => {
      unobserve()
      await relay.close()
    }
  }, 'Growth durable Workflow event delivery')
}
