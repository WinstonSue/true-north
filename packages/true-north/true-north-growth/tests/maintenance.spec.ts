/** Deterministic maintenance retries and teardown are synchronized on admitted operations. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as G from '../src/types.ts'
import { GrowthMaintenanceWorker, type GrowthMaintenancePorts } from '../src/maintenance.ts'

const receipt: G.GrowthReceipt = {
  status: 'applied',
  resource: { uri: 'tn://growth/maintenance/admission', revision: 1 },
  output: { id: brandString<G.GrowthId>('admission') },
}

it('retains the fixed instant and command identity after storage uncertainty', async (test) => {
  const retried = Promise.withResolvers<undefined>(),
    now = vi.fn().mockReturnValue('2026-11-13T13:00:00.000Z')
  const execute = vi
    .fn<GrowthMaintenancePorts['execute']>()
    .mockRejectedValueOnce(new Error('Outcome unknown'))
    .mockImplementation(async () => {
      retried.resolve(undefined)
      return receipt
    })
  const failed = vi.fn(),
    worker = new GrowthMaintenanceWorker({ execute, now, failed, refused: vi.fn() }, 'Asia/Shanghai', 60000, 1)
  test.onTestFinished(() => worker.close())
  worker.start()
  await retried.promise
  await worker.close()
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
  expect(now).toHaveBeenCalledOnce()
  expect(failed).toHaveBeenCalledOnce()
})

it('awaits an admitted due transaction before reporting disposal complete', async (test) => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>(),
    sequence: string[] = []
  const worker = new GrowthMaintenanceWorker(
    {
      now: () => '2026-11-13T13:00:00.000Z',
      failed: vi.fn(),
      refused: vi.fn(),
      execute: async () => {
        entered.resolve(undefined)
        await release.promise
        sequence.push('committed')
        return receipt
      },
    },
    'Asia/Shanghai',
    60000,
    1,
  )
  test.onTestFinished(async () => {
    release.resolve(undefined)
    await worker.close()
  })
  worker.start()
  await entered.promise
  const closing = worker.close().then(() => {
    sequence.push('closed')
  })
  release.resolve(undefined)
  await closing
  expect(sequence).toEqual(['committed', 'closed'])
})
