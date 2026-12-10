/** End-to-end ACP continuation through the built dsh profile and real file tools. */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { launchAcpTestAgent } from '@deepseek-ai/dsh-session-snapshot'
import { assertBuiltBenchmarkRuntime } from '../support/built-worker.ts'
import { resultText, WORKLOAD } from './workload.ts'

/** Boot, prompt rounds, and quiescent shutdown; independent persistence inspection is excluded. */
export interface ProfileReport {
  readonly totalMs: number
  readonly bootMs: number
  readonly turnsMs: number
  readonly closeMs: number
  readonly requests: number
  readonly toolCalls: number
  readonly checkpointedToolCalls: number
}

async function persistedCounts(root: string, id: string): Promise<{ requests: number; toolCalls: number; turns: number }> {
  const context = new Context()
  try {
    await context.plugin(JsonlSessionPersistence, { root, compression: 'zstd' })
    const handle = await context.sessionPersistence.open(SessionId(id), 'read')
    try {
      const { events } = await handle.read()
      return {
        requests: events.filter(event => event.type === 'assistant/message').length,
        toolCalls: events.filter(event => event.type === 'tool/result').length,
        turns: events.filter(event => event.type === 'turn/end').length,
      }
    } finally { await handle.close() }
  } finally { await context.fiber.dispose() }
}

async function run(root: string): Promise<ProfileReport> {
  const home = join(root, 'home')
  const cwd = join(root, 'workspace')
  const sessions = join(root, 'profile-sessions')
  await mkdir(cwd, { recursive: true })
  await mkdir(home, { recursive: true })
  await writeFile(join(cwd, 'synthetic.txt'), resultText(0))
  const patch = join(root, 'profile.patch.yml')
  await writeFile(patch, [
    '- id: llm-deepseek', '  disabled: true',
    '- id: acp', '  config:', '    provider: bench', '    model: bench',
    '- id: session-persistence-jsonl', '  config:', '    root: ' + JSON.stringify(sessions), '    compression: zstd',
    '- insert:',
    '    - id: str-replace-editor', "      name: '@deepseek-ai/dsh-tool-str-replace-editor'",
    '    - id: benchmark-model', '      name: ' + JSON.stringify(join(import.meta.dirname, 'profile-adapter.js')),
    '',
  ].join('\n'))
  const start = performance.now()
  const harness = launchAcpTestAgent({
    mode: 'lib',
    agent: {
      binScript: join(import.meta.dirname, '..', '..', '..', 'apps', 'cli', 'src', 'bin.ts'),
      libBinScript: join(import.meta.dirname, '..', '..', '..', 'apps', 'cli', 'lib', 'bin.js'),
      profile: 'acp', configPath: patch,
      tsconfigPath: join(import.meta.dirname, '..', '..', '..', 'tsconfig.json'),
    },
    cwd,
    env: { DSH_EXAMPLE_MODE: 'lib', HOME: home, USERPROFILE: home, DSH_TELEMETRY_DISABLED: '1',
      DSH_PERMISSION_MODE: 'danger-full-access' },
  })
  let closing: Promise<void> | undefined
  const close = (): Promise<void> => closing ??= harness.close()
  let expired = false
  const deadline = setTimeout(() => {
    expired = true
    // Termination also interrupts an EOF-driven close already waiting for the child.
    harness.child.kill('SIGTERM')
  }, 40_000)
  try {
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await harness.client.newSession({ cwd, mcpServers: [] })
    const booted = performance.now()
    for (let turn = 0; turn < WORKLOAD.profileTurns; turn++) {
      const result = await harness.client.prompt({ sessionId, prompt: [{ type: 'text', text: 'Read the synthetic file ' + String(turn) }] })
      if (result.stopReason !== 'end_turn') throw new Error('ACP profile benchmark did not complete a turn')
    }
    const turnsDone = performance.now()
    const completed = harness.updates.filter(update => update.sessionUpdate === 'tool_call_update' && update.status === 'completed')
    for (const update of completed) {
      if (update.sessionUpdate !== 'tool_call_update'
        || !update.content?.some(block => block.type === 'content' && block.content.type === 'text'
          && block.content.text.includes('export const synthetic = 42;'))) {
        throw new Error('ACP profile benchmark did not read the synthetic file')
      }
    }
    // Read while the ACP process still owns the writer: shutdown flush cannot satisfy this checkpoint assertion.
    const checkpoint = await persistedCounts(sessions, sessionId)
    if (checkpoint.toolCalls !== WORKLOAD.profileTurns * WORKLOAD.toolsPerLiveTurn) {
      throw new Error('ACP profile benchmark did not checkpoint every real tool result before shutdown')
    }
    const closeStarted = performance.now()
    await close()
    const end = performance.now()
    const persisted = await persistedCounts(sessions, sessionId)
    if (expired || persisted.requests !== WORKLOAD.profileTurns * 2 || persisted.turns !== WORKLOAD.profileTurns
      || completed.length !== WORKLOAD.profileTurns * WORKLOAD.toolsPerLiveTurn) {
      throw new Error('ACP profile benchmark did not persist every model request, turn, and real tool call')
    }
    const bootMs = booted - start
    const turnsMs = turnsDone - booted
    const closeMs = end - closeStarted
    return { totalMs: bootMs + turnsMs + closeMs, bootMs, turnsMs, closeMs,
      requests: persisted.requests, toolCalls: completed.length, checkpointedToolCalls: checkpoint.toolCalls }
  } catch (error) {
    throw new Error(`ACP continuation failed: ${harness.stderr()}`, { cause: error })
  } finally {
    clearTimeout(deadline)
    await close()
  }
}

assertBuiltBenchmarkRuntime(import.meta.url, {
  '@deepseek-ai/dsh-session-snapshot': import.meta.resolve('@deepseek-ai/dsh-session-snapshot'),
  '@deepseek-ai/dsh-session-persistence-jsonl': import.meta.resolve('@deepseek-ai/dsh-session-persistence-jsonl'),
})
const [root] = process.argv.slice(2)
if (root === undefined) throw new Error('usage: profile-continuation.worker.js <root>')
process.stdout.write(JSON.stringify(await run(root)) + '\n')
