/** Shared OutboxRelay backoff and poison-event quarantine prevent HoL blocking. */
import { expect, it, vi } from 'vitest'
import { OutboxRelay } from '../src/relay.ts'

it('quarantines a poison event after maxEventFailures and unblocks healthy events behind it', async () => {
  const queue = [
    { id: 'poison-1', poison: true },
    { id: 'healthy-2', poison: false },
  ]
  const delivered: string[] = []
  const errors: unknown[] = []
  const report = vi.fn((error: unknown) => {
    errors.push(error)
  })
  const relay = new OutboxRelay(
    {
      pending: async () => [...queue],
      eventId: event => event.id,
      deliver: async (event) => {
        if (event.poison) throw new Error('Malformed poison event')
        delivered.push(event.id)
        const index = queue.findIndex(item => item.id === event.id)
        if (index >= 0) queue.splice(index, 1)
      },
      report,
    },
    { name: 'Test relay', retryDelayMs: 5, maxRetryDelayMs: 10, maxEventFailures: 3 },
  )
  relay.start()
  try {
    await expect.poll(() => delivered).toEqual(['healthy-2'])
    expect(relay.quarantinedEventIds().has('poison-1')).toBe(true)
    expect(errors.length).toBeGreaterThanOrEqual(1)
  } finally {
    await relay.close()
  }
})
