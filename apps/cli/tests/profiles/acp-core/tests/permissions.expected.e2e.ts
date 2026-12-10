/** Cross-process permission persistence and reviewer results through the normal ACP application. */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { startAcpRuntime, type AcpRuntime } from '../../acp-runtime/runtime.ts'
import { runAcpCase } from './runtime.ts'

const fixture = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}.patch.yml`, import.meta.url))
const mock = fixture('mock-profile')
const permissions = fixture('auto-permissions')
const review = fixture('auto-review')
const auto = fileURLToPath(new URL('../../../../../../packages/experimental/auto-review/cordis.patch.yml', import.meta.url))

interface RecordRow { readonly type: string; readonly data?: Record<string, unknown> }

async function records(cwd: string): Promise<RecordRow[]> {
  const root = join(cwd, '.dsh', 'sessions')
  const files = (await readdir(root, { recursive: true })).filter(file => file.endsWith('.jsonl'))
  expect(files).toHaveLength(1)
  return (await readFile(join(root, files[0]!), 'utf8')).trim().split('\n')
    .map(line => JSON.parse(line) as RecordRow)
}

async function closeAndRemove(runtime: AcpRuntime | undefined, cwd: string): Promise<void> {
  const errors: unknown[] = []
  try { await runtime?.close() } catch (error) { errors.push(error) }
  try { await rm(cwd, { recursive: true, force: true }) } catch (error) { errors.push(error) }
  if (errors.length > 0) throw new AggregateError(errors, 'ACP permission case cleanup failed')
}

describe('ACP permission persistence', () => {
  it('resumes one durable Session across two independent ACP processes', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'acp-session-resume-'))
    let runtime: AcpRuntime | undefined
    try {
      const options = { cwd, provider: 'cli-mock', model: 'cli-mock', patches: [mock, permissions] }
      runtime = await startAcpRuntime({ ...options, env: { DSH_TEST_PRESET: 'danger-full-access' } })
      const sessionId = await runtime.newSession()
      await runtime.prompt(sessionId, 'Record the first wake.')
      await runtime.close()
      runtime = await startAcpRuntime({ ...options, env: { DSH_TEST_PRESET: 'read-only' } })
      await runtime.resumeSession(sessionId)
      const result = await runtime.prompt(sessionId, 'Continue from the first wake.')
      expect(result.finalResponse).toBe('CLI tool round trip complete: CLI_TOOL_ROUND_TRIP')
      await runtime.close()
      const rows = await records(cwd)
      expect(JSON.stringify(rows)).toContain('Record the first wake.')
      expect(JSON.stringify(rows)).toContain('Continue from the first wake.')
      expect(rows.filter(row => row.type === 'sandbox/mode').at(-1)?.data).toEqual({ mode: 'read-only' })
    } finally { await closeAndRemove(runtime, cwd) }
  })

  it.each(['allow', 'deny', 'malformed', 'failed'])(
    'runs the production Auto reviewer with a noninteractive %s response', async (mode) => {
      const result = await runAcpCase({
        tempDirPrefix: 'acp-auto-review-', provider: 'cli-mock', model: 'cli-mock',
        patches: [mock, review, permissions], prompt: 'Run the CLI probe.',
        env: { DSH_AUTO_REVIEW_TEST_MODE: mode, DSH_TEST_PRESET: 'auto', DSH_TEST_APPROVAL_POLICY: 'never' },
      })
      expect(result.events.some(event => event.type === 'approval/asked')).toBe(false)
      expect(result.events.filter(event => event.type === 'approval/policy').at(-1)?.data).toEqual({ policy: 'never' })
      const tool = result.events.find(event => event.type === 'tool/result')
      if (mode === 'allow') {
        expect(JSON.stringify(tool)).toContain('CLI_TOOL_ROUND_TRIP')
        expect(tool?.data.message.isError).not.toBe(true)
      } else {
        expect(tool?.data.message.isError).toBe(true)
        expect(tool?.data.error?.code).toBe(mode === 'deny' ? 'AUTO_REVIEW_DENIED' : 'AUTO_REVIEW_FAILED')
        expect(JSON.stringify(tool)).toContain('body was not executed')
        expect(JSON.stringify(tool)).not.toContain('CLI_TOOL_ROUND_TRIP')
      }
    },
  )

  it('preserves Auto through shutdown and refuses restore without its integration', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'acp-auto-shutdown-'))
    let runtime: AcpRuntime | undefined
    try {
      const options = { cwd, provider: 'auto-shutdown', model: 'auto-shutdown',
        patches: [fixture('auto-shutdown'), permissions] }
      let sessionId = ''
      for (const wake of [1, 2]) {
        runtime = await startAcpRuntime({ ...options, patches: [...options.patches, auto],
          env: { DSH_TEST_PRESET: wake === 1 ? 'auto' : '' } })
        if (wake === 1) sessionId = await runtime.newSession()
        else await runtime.resumeSession(sessionId)
        expect((await runtime.prompt(sessionId, 'Record this wake without calling tools.')).finalResponse).toBe('AUTO_SHUTDOWN_OK')
        await runtime.close()
        const rows = await records(cwd)
        expect(rows.filter(row => row.type === 'permission/preset').at(-1)?.data).toEqual({ preset: 'auto' })
        expect(rows.filter(row => row.type === 'turn/end')).toHaveLength(wake)
      }
      const before = await records(cwd)
      runtime = await startAcpRuntime(options)
      await expect(runtime.resumeSession(sessionId)).rejects.toThrow()
      await runtime.close()
      const after = await records(cwd)
      expect(after.slice(0, before.length)).toEqual(before)
      expect(after.slice(before.length).map(row => row.type)).toEqual(['session/end-seed'])
      runtime = await startAcpRuntime({ ...options, patches: [...options.patches, auto], env: { DSH_TEST_PRESET: 'read-only' } })
      await runtime.resumeSession(sessionId)
      await runtime.prompt(sessionId, 'Continue with read-only permissions.')
      await runtime.close()
      expect((await records(cwd)).filter(row => row.type === 'permission/preset').at(-1)?.data).toEqual({ preset: 'read-only' })
    } finally { await closeAndRemove(runtime, cwd) }
  })

  it('resumes an Auto denial with caller attribution and the saved policy', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'acp-auto-resume-'))
    let runtime: AcpRuntime | undefined
    try {
      const options = { cwd, provider: 'cli-mock', model: 'cli-mock', patches: [mock, review, permissions] }
      runtime = await startAcpRuntime({ ...options, env: {
        DSH_AUTO_REVIEW_TEST_MODE: 'deny', DSH_TEST_PRESET: 'auto', DSH_TEST_APPROVAL_POLICY: 'never',
      } })
      const sessionId = await runtime.newSession()
      const first = await runtime.prompt(sessionId, 'Run the CLI probe.')
      expect(first.events.find(event => event.type === 'tool/result')?.data.error?.code).toBe('AUTO_REVIEW_DENIED')
      await runtime.close()
      runtime = await startAcpRuntime({ ...options, env: { DSH_AUTO_REVIEW_TEST_MODE: 'allow' } })
      await runtime.resumeSession(sessionId)
      expect((await runtime.prompt(sessionId, 'I authorize the exact CLI probe. Retry it.')).finalResponse)
        .toBe('CLI tool round trip complete: CLI_TOOL_ROUND_TRIP')
      await runtime.close()
      const rows = await records(cwd)
      const sources = rows.filter(row => row.type === 'user/message')
        .map(row => row.data?.source).filter(source => typeof source === 'object' && source !== null && 'kind' in source && source.kind === 'user')
      expect(sources).toEqual([{ kind: 'user' }, { kind: 'user' }])
      expect(rows.filter(row => row.type === 'permission/preset').at(-1)?.data).toEqual({ preset: 'auto' })
      expect(rows.some(row => row.type === 'approval/asked')).toBe(false)
    } finally { await closeAndRemove(runtime, cwd) }
  })
})
