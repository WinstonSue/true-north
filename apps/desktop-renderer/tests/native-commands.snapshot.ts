/** Recorded core commands and plan decisions through the normal Electron application. */
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  fixtureContext, formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizeSessionSnapshot, normalizeSessionSnapshots,
  normalizedSystemPrompts, normalizedToolSchemas, parseSnapshotManifest,
  redactSessionSnapshotIds,
  type NormalizeContext,
} from '@deepseek-ai/dsh-session-snapshot'
import { desktopRemote as remote, launchDesktopSession, type DesktopSessionFixture } from './desktop-session.ts'
import { REPO_ROOT } from './support.ts'
import { verifyWorkflowConflictRecording } from '../../../snapshots/session/true-north-workflow-conflict/verify.mjs'

const OWNERS = [
  'desktop-context', 'desktop-ptc-context', 'manual-compact', 'permission-switch',
  'command-identity', 'command-attachments', 'goal-rounds', 'plan-review',
  'computer-use-cua-driver-mcp',
] as const
const mode = process.env.DSH_SNAPSHOT ?? 'replay'
const supported = process.platform === 'darwin' || process.platform === 'win32'
type UserContent = SessionEvent<'user/message'>['data']['content']
type Action = { kind: 'prompt'; content: UserContent } | { kind: 'command'; line: string }

async function compareNativeWriter(dir: string, raw: string, context: NormalizeContext): Promise<void> {
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  const [redacted] = redactSessionSnapshotIds([raw])
  if (redacted === undefined) throw new Error('Desktop writer output is empty')
  const current = normalizeSessionSnapshot(redacted, context, { identityMode: 'preserve' })
  const prompts = normalizedSystemPrompts(raw, context)
  const schemas = normalizedToolSchemas(raw, context)
  const prompt = formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1))
  const schema = formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1))
  const writer = join(dir, 'writer.expected.jsonl')
  const promptFile = join(dir, 'system-prompt.expected.md')
  const schemaFile = join(dir, 'tool-schemas.expected.json')
  if (mode === 'refresh') {
    await writeFile(writer, current)
    if (manifest.header?.systemPromptSource === undefined) await writeFile(promptFile, prompt)
    if (manifest.header?.toolSchemasSource === undefined) await writeFile(schemaFile, schema)
  }
  const expected = await readFile(writer, 'utf8')
  const [actualComparison] = normalizeSessionSnapshots([raw], context, { nativeWriterOutput: true })
  const [expectedComparison] = normalizeSessionSnapshots([expected], fixtureContext(expected), { nativeWriterOutput: true })
  expect(actualComparison).toBe(expectedComparison)
  expect(prompt, 'complete Desktop model system prompt sequence').toBe(await readFile(promptFile, 'utf8'))
  expect(schema, 'complete Desktop model tool schema sequence').toBe(await readFile(schemaFile, 'utf8'))
}

it.skipIf(!supported || process.env.DSH_EXAMPLE_MODE !== 'lib')(
  'replays true-north-workflow-conflict through the normal Electron carrier', async () => {
    const dir = join(REPO_ROOT, 'snapshots/session/true-north-workflow-conflict')
    const source = await readFile(join(dir, 'session.v4.jsonl'), 'utf8')
    const recorded = parseSessionLog(source)
    const fixture = await launchDesktopSession([join(dir, 'native.cordis.yml')], {
      DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_FILE: join(dir, 'session.v4.jsonl'),
      DSH_SNAPSHOT_OVERRIDE: join(dir, 'replay.override.json'), DEEPSEEK_API_KEY: 'snapshot-replay-key',
    })
    try {
      const { page, home, workspace } = fixture
      const seed = JSON.parse(await readFile(join(home, 'conflict-seed.json'), 'utf8')) as {
        ticket: { id: string; revision: number }
        originalPlans: { status: string }[]
      }
      const binding = { ticketId: seed.ticket.id, revision: seed.ticket.revision }
      const opened = await remote(page, 'trueNorthWorkflowAssist/open', { binding }) as { status: string; sessionId: string }
      expect(opened.status).toBe('started')
      const sessionId = opened.sessionId
      await page.evaluate((id) => { localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id })) }, sessionId)
      await page.reload()
      await page.locator('[data-composer-input]').first().waitFor()
      await waitForIdle(fixture, sessionId, { answered: 0 })
      expect(await remote(page, 'trueNorthWorkflowAssist/begin', { agentId: sessionId, binding })).toEqual({ status: 'existing' })
      const proposed = await remote(page, 'trueNorthWorkflow/snapshot', {}) as {
        tickets: { status: string }[]
        plans: { status: string }[]
      }
      const before = await remote(page, 'trueNorthGrowth/snapshot', {}) as { todos: { revision: number; status: string }[] }
      expect(before.todos[0]).toMatchObject({ revision: 3, status: 'todo' })
      expect(proposed.tickets[0]?.status).toBe('open')
      expect(proposed.plans[0]?.status).toBe(seed.originalPlans[0]?.status)
      expect(await remote(page, 'trueNorthWorkflow/resolveConflict', { input: {
        ...binding, revision: binding.revision + 1, action: 'retryWithRevision', expectedRevision: '3',
      } })).toMatchObject({ status: 'conflict' })
      expect(await remote(page, 'trueNorthWorkflow/resolveConflict', { input: {
        ...binding, action: 'acceptCurrent', expectedRevision: '2',
      } })).toMatchObject({ status: 'conflict', actualRevision: '3' })
      const unchanged = await remote(page, 'trueNorthGrowth/snapshot', {}) as { todos: { revision: number }[] }
      expect(unchanged.todos[0]?.revision).toBe(3)
      const applied = await remote(page, 'trueNorthWorkflow/resolveConflict', { input: {
        ...binding, action: 'retryWithRevision', expectedRevision: '3',
      } }) as { status: string }
      expect(['applied', 'noop']).toContain(applied.status)
      expect(await remote(page, 'trueNorthWorkflow/resolveConflict', { input: {
        ...binding, action: 'retryWithRevision', expectedRevision: '3',
      } })).toMatchObject({ status: 'rejected' })
      const followup = actions(recorded).find(action => action.kind === 'prompt')
      if (followup?.kind !== 'prompt') throw new Error('Conflict recording has no explicit reviewed follow-up')
      await remote(page, 'session/prompt', { request: {
        sessionId, requestId: 'native-conflict-review', mode: 'queue', content: followup.content,
      } })
      await waitForIdle(fixture, sessionId, { answered: 0 })
      await expect.poll(async () => {
        const inbox = await remote(page, 'trueNorthNotifications/snapshot', {}) as {
          items: { source: string; dedupeKey: string; readAt: number | null }[]
        }
        return inbox.items.some(row => row.source === 'workflow' && row.dedupeKey === `ticket:${binding.ticketId}` && row.readAt !== null)
      }, { timeout: 30_000 }).toBe(true)
      const artifacts = join(REPO_ROOT, '.artifacts')
      await mkdir(artifacts, { recursive: true })
      await page.screenshot({ path: join(artifacts, 'desktop-native-workflow-conflict-accepted.png') })
      await fixture.stop()
      const raw = await fixture.readSession(sessionId)
      if (raw === undefined) throw new Error('Desktop did not persist its conflict conversation')
      verifyWorkflowConflictRecording(workspace, [{ content: raw }])
      const context = fixtureContext(raw)
      await compareNativeWriter(dir, raw, context)
      expect(await readFile(join(dir, 'session.v4.jsonl'), 'utf8')).toBe(source)
    } finally { await fixture.close() }
  }, 180_000,
)

/** Command-admitted messages belong to their command, so submitting them again would execute a second task. */
function actions(events: readonly SessionEvent[]): Action[] {
  const result: Action[] = []
  const admitted = new Set<string>()
  let command: string | undefined
  for (const event of events) {
    if (event.type === 'command/run' && event.data.source.kind === 'user') {
      command = event.data.commandId
      result.push({ kind: 'command', line: `/${event.data.name}${event.data.args}` })
    } else if (event.type === 'agent/inbox/spliced' && command !== undefined) {
      for (const message of event.data.inserted) admitted.add(message.id)
    } else if (event.type === 'command/done' && event.data.commandId === command) {
      command = undefined
    } else if (event.type === 'user/message' && event.data.source.kind === 'user' && !admitted.has(event.data.id)) {
      result.push({ kind: 'prompt', content: event.data.content })
    }
  }
  return result
}

async function waitForIdle(fixture: DesktopSessionFixture, sessionId: string, reviews: { answered: number }): Promise<void> {
  for (let pending = 0; pending < 8; pending++) {
    const value = await remote(fixture.page, 'session/wait', { request: { sessionId, timeoutMs: 30_000 } }) as {
      reason: 'idle' | 'input-required' | 'timeout'
    }
    if (value.reason === 'idle') return
    if (value.reason !== 'input-required') throw new Error('Desktop Session did not settle within its public wait deadline')
    const card = fixture.page.locator('[data-plan-review-key]')
    await card.waitFor({ timeout: 30_000 })
    if (reviews.answered === 1) {
      await card.getByRole('button', { name: 'Approve', exact: true }).click()
    } else {
      await card.getByRole('button', { name: 'Request changes', exact: true }).click()
      if (reviews.answered === 0) {
        await remote(fixture.page, 'session/prompt', { request: {
          sessionId, requestId: 'native-plan-feedback', mode: 'queue',
          content: [{ type: 'text', text: 'Add rollback.' }], clientTimeZone: 'UTC',
        } })
      }
    }
    reviews.answered++
  }
  throw new Error('Desktop produced more plan decisions than the recorded interaction')
}

for (const owner of OWNERS) {
  it.skipIf(!supported || process.env.DSH_EXAMPLE_MODE !== 'lib')(
    `replays ${owner} through the normal Electron carrier`, async () => {
      const dir = join(REPO_ROOT, 'snapshots', owner === 'computer-use-cua-driver-mcp' ? 'session' : 'sdk', owner)
      const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
      expect(manifest.profile).toBe('desktop')
      const source = await readFile(join(dir, 'session.v4.jsonl'), 'utf8')
      const recorded = parseSessionLog(source)
      const request = recorded.find(event => event.type === 'request/header')
      if (request?.type !== 'request/header') throw new Error(`${owner}: missing recorded model route`)
      const route = request.data.header.config
      const runtime = join(dir, 'native.cordis.yml')
      let fixture: DesktopSessionFixture | undefined
      const failures: unknown[] = []
      try {
        fixture = await launchDesktopSession(owner === 'computer-use-cua-driver-mcp' ? [
          join(REPO_ROOT, 'snapshots/sdk/desktop-context/cordis.yml'), join(dir, 'cordis.snapshot.yml'),
          join(dir, 'native.cordis.yml'),
        ] : [
          join(REPO_ROOT, 'snapshots/sdk/desktop-context/cordis.yml'),
          join(REPO_ROOT, 'snapshots/sdk/desktop-context/cordis.snapshot.yml'),
          ...owner === 'command-identity' ? [join(dir, 'runtime.cordis.yml')] : [],
          ...owner === 'command-attachments' ? [join(dir, 'capture.cordis.yml')] : [],
          runtime,
        ], {
          DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_FILE: join(dir, 'session.v4.jsonl'),
          DSH_SNAPSHOT_PROVIDER: route.provider, DSH_SNAPSHOT_MODEL: route.model,
          DEEPSEEK_API_KEY: 'snapshot-replay-key',
          ...manifest.replay?.override === true ? { DSH_SNAPSHOT_OVERRIDE: join(dir, 'replay.override.json') } : {},
        }, owner === 'computer-use-cua-driver-mcp'
          ? workspace => cp(join(dir, 'workspace'), workspace, { recursive: true }) : undefined)
        const { page, workspace } = fixture
        await remote(page, 'workspace/create', { request: { path: workspace } })
        const created = await remote(page, 'session/create', { request: {
          cwd: workspace, agentPreset: owner === 'desktop-ptc-context' ? 'ptc' : 'standard',
        } }) as { sessionId: string }
        expect(created.sessionId).toBeTypeOf('string')
        const sessionId = created.sessionId
        await remote(page, 'session/selectModel', { request: { sessionId, ...route } })
        await page.evaluate((id) => { localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id })) }, sessionId)
        await page.reload()
        await page.locator('[data-composer-input]').first().waitFor()
        const reviews = { answered: 0 }
        const setupPermission = owner === 'permission-switch' || owner === 'command-identity'
        if (setupPermission) await remote(page, 'commands/execute', {
          agentId: sessionId, line: `/${owner === 'command-identity' ? 'access' : 'permission'} danger-full-access`, submittedAttachments: [],
        })
        const attachments = manifest.input?.attachments?.map(image => ({ type: 'image', mediaType: image.mediaType, data: image.data })) ?? []
        const commandResponses: unknown[] = []
        let promptIndex = 0
        for (const action of actions(recorded)) {
          if (action.kind === 'command') {
            commandResponses.push(await remote(page, 'commands/execute', {
              agentId: sessionId, line: action.line,
              submittedAttachments: owner === 'command-attachments' ? attachments : [],
            }))
          } else {
            await remote(page, 'session/prompt', { request: {
              sessionId, requestId: `native-${owner}-${String(promptIndex++)}`, mode: 'queue', clientTimeZone: 'UTC',
              content: action.content.map((block) => {
                if (block.type === 'text') return block
                if (block.type !== 'image') throw new Error(`${owner}: unsupported recorded prompt block ${block.type}`)
                const image = manifest.input?.attachments?.find(image => image.id === block.attachment.attachmentId)
                if (image === undefined) throw new Error(`${owner}: missing recorded image bytes`)
                return { type: 'image', mediaType: image.mediaType, data: image.data }
              }),
            } })
          }
          await waitForIdle(fixture, sessionId, reviews)
        }
        await expect.poll(async () => {
          const log = await fixture!.readSession(sessionId)
          if (log === undefined) return false
          const events = parseSessionLog(log)
          return events.some(event => event.type === 'turn/end') && events.at(-1)?.type !== 'turn/start'
        }, { timeout: 30_000 }).toBe(true)
        const artifacts = join(REPO_ROOT, '.artifacts')
        await mkdir(artifacts, { recursive: true })
        await page.screenshot({ path: join(artifacts, `desktop-native-${owner}-accepted.png`) })
        await fixture.stop()
        const raw = await fixture.readSession(sessionId)
        if (raw === undefined) throw new Error(`${owner}: Desktop did not persist its Session`)
        const events = parseSessionLog(raw)
        const outcomes = (log: readonly SessionEvent[]): object[] => log.flatMap(event => event.type === 'tool/result'
          ? [{ callId: event.data.message.toolCallId, isError: event.data.message.isError === true }] : [])
        if (owner === 'plan-review') {
          // Request changes dismisses the native review; feedback is a separate user message.
          expect(outcomes(events)).toEqual([
            { callId: 'commands-tool-1', isError: false },
            { callId: 'commands-tool-2', isError: false },
            { callId: 'commands-tool-4', isError: false },
          ])
        } else {
          expect(outcomes(events), 'native tool effects retain historical success and failure outcomes').toEqual(outcomes(recorded))
        }
        if (owner === 'computer-use-cua-driver-mcp') {
          const results = events.flatMap(event => event.type === 'tool/result' ? [event.data.message] : [])
          expect(results).toHaveLength(1)
          expect(results[0]?.content.some(block => block.type === 'image')).toBe(true)
          const calls = (await readFile(join(fixture.home, 'computer-use-fixture/driver.ndjson'), 'utf8'))
            .split('\n').filter(Boolean).map(line => JSON.parse(line) as { event: string; name?: string; arguments?: object })
          expect(calls.filter(call => call.event === 'call').map(call => ({ name: call.name, arguments: call.arguments })))
            .toEqual([{ name: 'screenshot', arguments: { display: 0 } }])
          expect(calls.at(-1)?.event).toBe('exit')
        }
        const commands = events.filter(event => event.type === 'command/run')
        const done = events.filter(event => event.type === 'command/done')
        const expectedCommands = recorded.filter(event => event.type === 'command/run').map(event => event.data.name)
        expect(commands.map(event => event.data.name)).toEqual([
          ...setupPermission ? [owner === 'command-identity' ? 'access' : 'permission'] : [], ...expectedCommands,
        ])
        expect(done.map(event => event.data.commandId)).toEqual(commands.map(event => event.data.commandId))
        if (owner === 'permission-switch' || owner === 'command-identity') {
          expect(done.map(event => event.data.kind)).toEqual(['success', 'success', 'success', 'error'])
          expect(events.filter(event => event.type === 'permission/preset').map(event => event.data.preset).slice(-2))
            .toEqual(['danger-full-access', 'read-only'])
        }
        if (owner === 'manual-compact') {
          expect(events.filter(event => event.type === 'compaction/summary')).toHaveLength(1)
          expect(events.some(event => event.type === 'turn/end' && event.data.reason.kind === 'error')).toBe(false)
        }
        if (owner === 'goal-rounds') {
          expect(events.filter(event => event.type === 'goal/change').map(event => event.data.operation)).toEqual(['create', 'complete'])
          expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'goal')).toHaveLength(2)
        }
        if (owner === 'plan-review') {
          expect(reviews.answered).toBe(3)
          expect(events.filter(event => event.type === 'plan/mode').map(event => event.data.active)).toEqual([true, false, true, false])
          expect(events.some(event => event.type === 'user/message'
            && event.data.content.some(block => block.type === 'text' && block.text === 'Add rollback.'))).toBe(true)
          expect(JSON.stringify(events.filter(event => event.type === 'tool/result'))).toContain('Plan approved')
        }
        if (owner === 'command-attachments') {
          expect(done.map(event => event.data.kind)).toEqual(['success', ...Array.from({ length: 7 }, () => 'error')])
          expect(commandResponses).toHaveLength(8)
          expect(events.some(event => event.type === 'user/message' && event.data.source.kind === 'user'
            && event.data.content.some(block => block.type === 'image'))).toBe(true)
        }
        expect(JSON.stringify(events)).not.toContain('llm-replay: script exhausted')
        const context = { sessionIds: [sessionId], cwd: workspace }
        await compareNativeWriter(dir, raw, context)
        expect(await readFile(join(dir, 'session.v4.jsonl'), 'utf8')).toBe(source)
      } catch (error) {
        failures.push(error)
        if (fixture !== undefined && !fixture.page.isClosed()) {
          const artifacts = join(REPO_ROOT, '.artifacts')
          await mkdir(artifacts, { recursive: true })
          await fixture.page.screenshot({ path: join(artifacts, `desktop-native-${owner}-${String(process.pid)}.png`) })
            .catch((captureError: unknown) => { failures.push(captureError) })
          await writeFile(join(artifacts, `desktop-native-${owner}-${String(process.pid)}.txt`), await fixture.page.locator('body').innerText())
            .catch((captureError: unknown) => { failures.push(captureError) })
        }
      } finally {
        await fixture?.close().catch((error: unknown) => { failures.push(error) })
      }
      if (failures.length > 0) throw new AggregateError(failures, `${owner}: native Desktop snapshot failed`)
    }, 180_000,
  )
}
