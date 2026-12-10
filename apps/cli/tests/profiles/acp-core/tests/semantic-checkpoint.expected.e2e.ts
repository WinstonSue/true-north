import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import {
  fixtureContext,
  normalizeSessionSnapshot,
  normalizeSessionSnapshots,
  type NormalizeContext,
} from '@deepseek-ai/dsh-session-snapshot'
import { LOADER_SMOKE_TEST_TIMEOUT_MS } from '@deepseek-ai/dsh-loader-smoke'
import { createUserMessage, ToolCallId, createMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, SESSION_FORMAT_VERSION, SessionId, type SessionEvent, type SessionHeader } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { logPath } from '../../../../../../packages/session/session-persistence-jsonl/src/format.ts'
import { describe, expect, it } from 'vitest'
import { runAcpCase } from './runtime.ts'

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), '../../headless/tests/expected/semantic-checkpoint')
const replayFixture = join(fixtureDir, 'replay.jsonl')
const replayOverride = join(fixtureDir, 'replay.override.json')
const sessionExpected = join(fixtureDir, 'session.expected.jsonl')
const configPath = fileURLToPath(new URL('../fixtures/semantic-checkpoint-snapshot.patch.yml', import.meta.url))
const sessionId = SessionId('semantic-checkpoint-unknown-outcome')
const task = 'Continue safely from the interrupted operation.'

/** Compare one current normalized Session with its generation-aware committed fixture. */
async function expectSession(actual: string, expectedPath: string): Promise<void> {
  const expected = await readFile(expectedPath, 'utf8')
  const parse = (content: string): Record<string, unknown>[] => content.split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as Record<string, unknown>)
  expect(normalizeSessionSnapshots([actual], fixtureContext(actual)).map(parse))
    .toEqual(normalizeSessionSnapshots([expected], fixtureContext(expected)).map(parse))
}

async function seedInterruptedSession(root: string, cwd: string): Promise<string> {
  const ctx = new Context()
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  const meta: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id: sessionId,
    createdAt: 1,
    isSeeded: false,
    cwd,
    delegationDepth: 0,
  }
  const events: SessionEvent[] = [
    { type: 'turn/start', seq: SessionSeq(0), time: 10, data: { turn: 1 } },
    { type: 'step/start', seq: SessionSeq(1), time: 11, data: { turn: 1, step: 1 } },
    {
      type: 'system/message', seq: SessionSeq(2), time: 12,
      data: { turn: 1, step: 1, message: createMessage({ role: 'system', content: [], source: { kind: 'system-prompt' } }) },
      surfaceOp: 'append',
    },
    { type: 'user/message', seq: SessionSeq(3), time: 13, data: createUserMessage({
      content: [{ type: 'text', text: 'Perform one side-effecting remote mutation.' }], source: { kind: 'user' },
    }), surfaceOp: 'append' },
    {
      type: 'assistant/message',
      seq: SessionSeq(4),
      time: 14,
      data: {
        turn: 1,
        step: 1,
        stream: [],
        message: createMessage({
          role: 'assistant',
          content: [{ type: 'tool-call', id: ToolCallId('unknown-outcome-call'), name: 'write_remote', arguments: '{"value":1}' }],
          source: {
            kind: 'model',
            ...{ provider: 'deepseek-official', model: 'deepseek-v4-flash' },
          },
        }),
      },
      surfaceOp: 'append',
    },
    {
      type: 'tool/call',
      seq: SessionSeq(5),
      time: 15,
      data: {
        turn: 1,
        step: 1,
        callId: ToolCallId('unknown-outcome-call'),
        name: 'write_remote',
        arguments: '{"value":1}',
      },
    },
  ]
  try {
    const handle = await ctx.sessionPersistence.create(meta)
    await handle.append(events)
    await handle.close()
    return logPath(root, meta.cwd, meta.id, 'none')
  } finally {
    await ctx.fiber.dispose()
  }
}

describe('semantic checkpoint recovery snapshot', () => {
  it('resumes an unknown tool outcome through the ACP application', async () => {
    let cwd = ''
    let sessionPath = ''
    const result = await runAcpCase({
      tempDirPrefix: 'dsh-semantic-snapshot-',
      configPath,
      prompt: task, resumeSessionId: sessionId,
      env: {
        DSH_SNAPSHOT_FILE: replayFixture,
        DSH_SNAPSHOT_OVERRIDE: replayOverride,
      },
      prepare: async (runCwd) => {
        cwd = runCwd
        sessionPath = await seedInterruptedSession(join(runCwd, '.dsh', 'sessions'), runCwd)
      },
      inspect: async () => {
        const normalization: NormalizeContext = { sessionIds: [sessionId], cwd }
        const session = normalizeSessionSnapshot(await readFile(sessionPath, 'utf8'), normalization)
        await expectSession(session, sessionExpected)
        expect(session).toContain('TOOL_OUTCOME_UNKNOWN')
        expect(session).toContain('Do not retry blindly.')
      },
    })

    expect(result.stderr).toBe('')
    expect(result.finalResponse).toBe('I will verify the external state before deciding whether to retry the side-effecting operation.')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
