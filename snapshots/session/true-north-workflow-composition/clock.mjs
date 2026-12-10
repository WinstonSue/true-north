/** Process-local Date control; native domain writes and Session events retain their actual timestamps. */
import { mock } from 'node:test'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { Service } from '@deepseek-ai/cordis'

export default class WorkflowSnapshotClock extends Service {
  constructor(ctx) {
    super(ctx, 'workflowSnapshotClock')
    // Equal timestamps order resource rows by id; monotonic ids keep that fixture order stable.
    let ordinal = 0
    const uuid = mock.method(crypto, 'randomUUID', () => `00000000-0000-4000-8000-${(++ordinal).toString(16).padStart(12, '0')}`)
    syncBuiltinESMExports()
    ctx.effect(() => () => { uuid.mock.restore(); syncBuiltinESMExports() })
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-13T04:00:00.000Z') })
    ctx.effect(() => () => { mock.timers.reset() })
  }
}
