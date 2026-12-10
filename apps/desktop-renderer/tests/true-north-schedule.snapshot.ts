/** The shipped personal preset retains native Schedule tools and their authorization policy. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizedSystemPrompts,
  normalizedToolSchemas } from '@deepseek-ai/dsh-session-snapshot'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { fixtureUserPrompts, launchWebScaffold, rawSessionLog, recordFixture, webSnapshotMode } from './scaffold.ts'
import { REPO_ROOT } from './support.ts'

const DIR = fileURLToPath(new URL('../../../snapshots/web/true-north-schedule', import.meta.url))
const FIXTURE = join(DIR, 'session.v4.jsonl')
const MODE = webSnapshotMode()

class ScheduleRosterAdapter extends LlmAdapter {
  private request = 0
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  override async *stream(): AsyncIterable<StreamChunk> {
    if (this.request++ === 0) {
      const id = ToolCallId('list-personal-schedules')
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: 'schedule_list', argumentsDelta: '{}' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'schedule_list', arguments: '{}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = 'There are no scheduled tasks.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('replays the personal Schedule tool roster and a read-only task query', async () => {
  const scaffold = await launchWebScaffold({
    ...(MODE === 'record' ? { recordingAdapter: { providers: ['true-north-schedule-test'], adapter: new ScheduleRosterAdapter() } } : { replayFixture: FIXTURE }),
    compareReplaySession: true,
    replayProviders: [{ id: 'true-north-schedule-test', name: 'Schedule fixture', models: [{ id: 'schedule-roster' }] }],
    extraOverlayPath: [join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'), join(DIR, 'cordis.snapshot.yml')],
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  try {
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'true-north-schedule-test', model: 'schedule-roster' })
    const { sessionId } = await scaffold.ctx.sessionController.create({ cwd: scaffold.workspaceCwd })
    const agent = scaffold.ctx.agents.get(sessionId)
    if (!agent) throw new Error('Personal schedule query has no Agent')
    const prompt = MODE === 'record' ? 'List my scheduled tasks.' : fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]!
    agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
    await agent.whenIdle()
    const raw = rawSessionLog(agent.session), context = { sessionIds: [String(sessionId)], cwd: scaffold.workspaceCwd }
    const schemas = normalizedToolSchemas(raw, context), prompts = normalizedSystemPrompts(raw, context)
    const names = schemas[0]?.map(tool => (tool as { name: string }).name)
    expect(names).toEqual(expect.arrayContaining(['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit']))
    for (const name of ['shell', 'write', 'edit']) expect(names).not.toContain(name)
    expect(prompts[0]).toContain("Only create or modify scheduled tasks at the user's explicit request")
    const results = agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(1)
    expect(JSON.stringify(results[0]?.data.message.content)).toContain('items')
    expect(await scaffold.ctx.schedule.catalog()).toEqual([])
    if (MODE === 'record') {
      await recordFixture(scaffold, sessionId, FIXTURE)
      await writeFile(join(DIR, 'system-prompt.expected.md'), formatSystemPromptSnapshot(prompts[0]!, prompts.slice(1)))
      await writeFile(join(DIR, 'tool-schemas.expected.json'), formatToolSchemasSnapshot(schemas[0]!, schemas.slice(1)))
    }
  } finally {
    await scaffold.close()
  }
})
