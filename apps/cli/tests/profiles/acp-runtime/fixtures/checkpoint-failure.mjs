/** Reject durable checkpoints without changing background JSONL writes. */
import { appendFileSync } from 'node:fs'
export const name = 'acp-checkpoint-failure'
export const inject = ['sessionPersistence']

/**
 * Install a storage-failure signal at the public session flush event.
 * @param ctx - Plugin context owning the flush listener.
 */
export function apply(ctx) {
  ctx.on('session/flush', () => {
    appendFileSync(process.env.DSH_TEST_CHECKPOINT_MARKER, 'flush\n')
    throw new Error('checkpoint persistence unavailable')
  })
}
