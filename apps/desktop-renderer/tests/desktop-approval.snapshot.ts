/** Recorded internal approvals answered through the normal Electron application. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import { SESSION_FORMAT_VERSION, type SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-user-approval'
import {
  captureExpectedWorkspaceSnapshot, captureWorkspaceSnapshot,
  formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizeSessionSnapshot, normalizeSessionSnapshots,
  normalizedSystemPrompts, normalizedToolSchemas, parseSnapshotManifest, redactSessionSnapshotIds, sessionHeaderVersion,
} from '@deepseek-ai/dsh-session-snapshot'
import { desktopRemote as remote, launchDesktopSession, type DesktopSessionFixture } from './desktop-session.ts'
import { REPO_ROOT } from './support.ts'

const mode = process.env.DSH_SNAPSHOT ?? 'replay'
const supported = process.platform === 'darwin' || process.platform === 'win32'

it.skipIf(!supported || process.env.DSH_EXAMPLE_MODE !== 'lib')(
  'replays internal approval decisions through the normal Electron carrier', async () => {
    const dir = join(REPO_ROOT, 'snapshots/sdk/approval')
    const source = await readFile(join(dir, 'session.v4.jsonl'), 'utf8')
    const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
    expect(manifest.profile).toBe('desktop')
    const recorded = parseSessionLog(source)
    const request = recorded.find(event => event.type === 'request/header')
    if (request?.type !== 'request/header') throw new Error('Approval recording has no model route')
    const route = request.data.header.config
    const prompts = recorded.filter((event): event is SessionEvent<'user/message'> => event.type === 'user/message' && event.data.source.kind === 'user')
    const decisions = recorded.filter(event => event.type === 'approval/decided')
    expect(decisions.map(event => event.data.outcome)).toEqual(['allowed-once', 'rejected'])
    let fixture: DesktopSessionFixture | undefined
    const failures: unknown[] = []
    try {
      fixture = await launchDesktopSession([
        join(REPO_ROOT, 'snapshots/sdk/desktop-context/cordis.yml'),
        join(REPO_ROOT, 'snapshots/sdk/desktop-context/cordis.snapshot.yml'),
        join(dir, 'runtime.cordis.yml'),
      ], {
        DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_FILE: join(dir, 'session.v4.jsonl'),
        DSH_SNAPSHOT_PROVIDER: route.provider, DSH_SNAPSHOT_MODEL: route.model,
        DEEPSEEK_API_KEY: 'snapshot-replay-key',
      })
      const { page, workspace } = fixture
      await remote(page, 'workspace/create', { request: { path: workspace } })
      const { sessionId } = await remote(page, 'session/create', { request: { cwd: workspace, agentPreset: 'standard' } }) as { sessionId: string }
      await remote(page, 'session/selectModel', { request: { sessionId, ...route } })
      await page.evaluate((id) => { localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id })) }, sessionId)
      await page.reload()
      await page.locator('[data-composer-input]').first().waitFor()
      for (const [index, prompt] of prompts.entries()) {
        await remote(page, 'session/prompt', { request: {
          sessionId, requestId: `recorded-approval-${String(index)}`, mode: 'queue',
          content: prompt.data.content, clientTimeZone: 'UTC',
        } })
        const card = page.locator('[data-approval-key]')
        await card.waitFor({ timeout: 30_000 })
        expect(await card.innerText()).toContain('write approval marker')
        const outcome = decisions[index]?.data.outcome
        if (outcome !== 'allowed-once' && outcome !== 'rejected') throw new Error('Approval recording has no matching one-shot decision')
        await card.getByRole('button', { name: outcome === 'allowed-once' ? 'Allow once' : 'Reject', exact: true }).click()
        const settled = await remote(page, 'session/wait', { request: { sessionId, timeoutMs: 30_000 } }) as { reason: string }
        expect(settled.reason).toBe('idle')
      }
      await fixture.stop()
      const raw = await fixture.readSession(sessionId)
      if (raw === undefined) throw new Error('Desktop did not persist the approval Session')
      const events = parseSessionLog(raw)
      expect(events.filter(event => event.type === 'approval/decided').map(event => event.data.outcome))
        .toEqual(decisions.map(event => event.data.outcome))
      expect(events.filter(event => event.type === 'assistant/message').map(event => event.data.message.content))
        .toEqual(recorded.filter(event => event.type === 'assistant/message').map(event => event.data.message.content))
      expect(events.filter(event => event.type === 'turn/end').map(event => event.data.reason)).toEqual([
        { kind: 'completed' }, { kind: 'completed' },
      ])
      expect(JSON.stringify(events)).not.toContain('llm-replay: script exhausted')
      expect(await captureWorkspaceSnapshot(workspace, { ignoredRootEntries: ['.dsh'] }))
        .toEqual(await captureExpectedWorkspaceSnapshot(join(dir, 'workspace.expected')))
      const context = { sessionIds: [sessionId], cwd: workspace }
      const [redacted] = redactSessionSnapshotIds([raw])
      if (redacted === undefined) throw new Error('Desktop produced no current approval writer output')
      const current = normalizeSessionSnapshot(redacted, context, { identityMode: 'preserve' })
      const writer = join(dir, 'writer.expected.jsonl')
      if (mode === 'refresh') {
        await writeFile(writer, current)
        const prompts = normalizedSystemPrompts(raw, context)
        const schemas = normalizedToolSchemas(raw, context)
        await writeFile(join(dir, 'system-prompt.expected.md'), formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1)))
        await writeFile(join(dir, 'tool-schemas.expected.json'), formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1)))
      }
      const expected = await readFile(writer, 'utf8')
      expect(sessionHeaderVersion(expected, writer)).toBe(SESSION_FORMAT_VERSION)
      expect(normalizeSessionSnapshots([raw], context, { nativeWriterOutput: true }))
        .toEqual(normalizeSessionSnapshots([expected], context, { nativeWriterOutput: true }))
      expect(await readFile(join(dir, 'session.v4.jsonl'), 'utf8')).toBe(source)
    } catch (error) {
      failures.push(error)
      if (fixture !== undefined && !fixture.page.isClosed()) {
        const artifacts = join(REPO_ROOT, '.artifacts')
        await mkdir(artifacts, { recursive: true })
        await fixture.page.screenshot({ path: join(artifacts, `desktop-internal-approval-${String(process.pid)}.png`) })
          .catch((captureError: unknown) => { failures.push(captureError) })
        await fixture.page.locator('body').innerText()
          .then(text => writeFile(join(artifacts, `desktop-internal-approval-${String(process.pid)}.txt`), text))
          .catch((captureError: unknown) => { failures.push(captureError) })
      }
    } finally {
      await fixture?.close().catch((error: unknown) => { failures.push(error) })
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Desktop internal approval snapshot failed')
  }, 180_000,
)
