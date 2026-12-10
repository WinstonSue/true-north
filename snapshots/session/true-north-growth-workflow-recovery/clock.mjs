/** The isolated native recording owns Date; timers and all domain writers remain real. */
import { mock } from 'node:test'
import { Service } from '@deepseek-ai/cordis'

export default class GrowthRecoveryClock extends Service {
  constructor(ctx) {
    super(ctx, 'growthRecoveryClock')
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-13T04:00:00.000Z') })
    ctx.effect(() => () => { mock.timers.reset() })
  }
}
