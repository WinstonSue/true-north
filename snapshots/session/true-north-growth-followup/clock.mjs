/** Process-local Date control keeps actual domain result timestamps deterministic without rewriting tool text. */
import { mock } from 'node:test'
import { Service } from '@deepseek-ai/cordis'

/** Each scenario process exclusively owns this clock and restores it after its consumers dispose. */
export default class GrowthSnapshotClock extends Service {
  constructor(ctx) {
    super(ctx, 'growthSnapshotClock')
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-13T04:00:00.000Z') })
    ctx.effect(() => () => { mock.timers.reset() })
  }
}
