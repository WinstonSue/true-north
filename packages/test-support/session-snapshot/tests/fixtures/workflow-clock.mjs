/** Process-local Date control, restored after its native service consumers dispose. */
import { mock } from 'node:test'
import { Service } from '@deepseek-ai/cordis'

export default class WorkflowSnapshotClock extends Service {
  constructor(ctx) {
    super(ctx, 'workflowSnapshotClock')
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-13T04:00:00.000Z') })
    ctx.effect(() => () => { mock.timers.reset() })
  }
}
