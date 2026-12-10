/** ACP refuses Session admission when durable storage fails, including without the optional checkpoint policy. */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startAcpRuntime } from './runtime.ts'
import { describe, expect, it, onTestFinished } from 'vitest'

const dshBin = fileURLToPath(new URL('../../../lib/bin.js', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/checkpoint-failure.mjs', import.meta.url))

describe.skipIf(!existsSync(dshBin))('ACP durable Session admission', () => {
  it.each([false, true])('checkpoint storage failure with policy disabled=%s', async (disabled) => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-acp-checkpoint-'))
    const marker = join(root, 'checkpoint-failed')
    onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
    let modelRequests = 0
    const server = createServer((request, response) => {
      request.resume()
      request.on('end', () => {
        modelRequests += 1
        const events = [
          { type: 'message_start', message: { id: 'checkpoint-response', model: 'deepseek-v4-flash', usage: { input_tokens: 3, output_tokens: 0 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'OK' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
          { type: 'message_stop' },
        ]
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
      })
    })
    onTestFinished(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        })
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('model server has no TCP address')
    const patch = join(root, 'checkpoint.patch.yml')
    await writeFile(patch, JSON.stringify([
      { id: 'session-log-deepseek', disabled: true },
      { insert: [{ id: 'checkpoint-failure', name: fixture }] },
      ...disabled ? [{ id: 'session-checkpoint-policy', disabled: true }] : [],
    ]))
    const harness = await startAcpRuntime({
      cwd: root, patches: [patch],
      env: { ...process.env, DEEPSEEK_API_KEY: 'keyless-checkpoint-test',
        DSH_TEST_CHECKPOINT_MARKER: marker,
        DEEPSEEK_BASE_URL: `http://127.0.0.1:${String(address.port)}` },
    })
    onTestFinished(async () => { await harness.close() })
    await expect(harness.newSession()).rejects.toThrow()
    expect(modelRequests).toBe(0)
    expect(await readFile(marker, 'utf8')).toContain('flush')
  })
})
