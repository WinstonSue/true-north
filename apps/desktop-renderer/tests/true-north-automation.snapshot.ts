/** Personal tools create and read fixed-version workflow tasks in the shipped composition. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { WorkflowContributionId, WorkflowDefinitionId } from '@deepseek-ai/dsh-true-north-workflow/types'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizedSystemPrompts, normalizedToolSchemas } from '@deepseek-ai/dsh-session-snapshot'
import { fixtureUserPrompts, launchWebScaffold, rawSessionLog, recordFixture, webSnapshotMode } from './scaffold.ts'
import { REPO_ROOT } from './support.ts'

const DIR = fileURLToPath(new URL('../../../snapshots/web/true-north-automation', import.meta.url))
const FIXTURE = join(DIR, 'session.v4.jsonl')
const MODE = webSnapshotMode()
const definitionId = brandString<WorkflowDefinitionId>('daily-automation-fixture')

class AutomationAdapter extends LlmAdapter {
  private request = 0
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  override async *stream(): AsyncIterable<StreamChunk> {
    const step = this.request++
    if (step < 2) {
      const name = step === 0 ? 'schedule_create' : 'schedule_list', id = ToolCallId(`workflow-task-${step}`)
      const args = step === 0 ? JSON.stringify({ title: 'Daily workflow', requestId: 'daily-workflow-creation', rrule: 'DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY',
        execution: { kind: 'true-north-workflow', payload: { definitionId, definitionVersion: 1 } } }) : '{}'
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = 'Created the daily workflow schedule with published version 1. New publications will not change it.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('replays creating a workflow task without message content or a Session destination', async () => {
  onTestFinished(() => { vi.useRealTimers() })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T01:00:00.000Z'))
  const scaffold = await launchWebScaffold({
    ...(MODE === 'record' ? { recordingAdapter: { providers: ['true-north-schedule-test'], adapter: new AutomationAdapter() } } : { replayFixture: FIXTURE }), compareReplaySession: true,
    replayProviders: [{ id: 'true-north-schedule-test', name: 'Schedule fixture', models: [{ id: 'schedule-roster' }] }],
    extraOverlayPath: [join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'), join(DIR, 'cordis.snapshot.yml')],
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')], agentPresets: { default: 'personal' },
  })
  try {
    const draft = await scaffold.ctx.trueNorthWorkflow.createDefinition({ id: definitionId, title: 'Daily reviewed todo', graph: {
      schemaVersion: 1, start: { eventContributionId: brandString<WorkflowContributionId>('schedule.due') },
      rollbackPolicy: 'confirmThenCompensate', bindings: [],
      nodes: [{ key: 'create', kind: 'command', contributionId: brandString<WorkflowContributionId>('growth.createTodo'), config: { title: 'Scheduled todo' } }],
      edges: [{ key: 'start-create', from: 'start', to: 'create' }],
    } })
    if (draft.status !== 'updated') throw new Error(JSON.stringify(draft))
    const published = await scaffold.ctx.trueNorthWorkflow.publishDefinition(definitionId, draft.value.revision)
    expect(published.status).toBe('updated')
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'true-north-schedule-test', model: 'schedule-roster' })
    const { sessionId } = await scaffold.ctx.sessionController.create({ cwd: scaffold.workspaceCwd })
    const agent = scaffold.ctx.agents.get(sessionId)
    if (!agent) throw new Error('Automation fixture has no Agent')
    const prompt = MODE === 'record' ? 'Create a daily schedule at 09:00 UTC from January 1, 2099 for workflow daily-automation-fixture, published version 1.' : fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]
    if (prompt === undefined) throw new Error('Automation recording has no user prompt')
    agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
    await agent.whenIdle()
    const raw = rawSessionLog(agent.session), context = { sessionIds: [String(sessionId)], cwd: scaffold.workspaceCwd }
    const schemas = normalizedToolSchemas(raw, context), prompts = normalizedSystemPrompts(raw, context)
    const tasks = await scaffold.ctx.schedule.catalog()
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ execution: { kind: 'true-north-workflow', payload: { definitionVersion: 1 } } })
    expect(tasks[0]).not.toHaveProperty('target')
    expect(tasks[0]).not.toHaveProperty('prompt')
    expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).plans).toEqual([])
    const initialPrompt = prompts[0], initialSchema = schemas[0]
    if (initialPrompt === undefined || initialSchema === undefined) throw new Error('Automation recording has no model request')
    const pin = join(DIR, '../true-north-schedule')
    expect(formatSystemPromptSnapshot(initialPrompt, prompts.slice(1)))
      .toBe(await readFile(join(pin, 'system-prompt.expected.md'), 'utf8'))
    expect(formatToolSchemasSnapshot(initialSchema, schemas.slice(1)))
      .toBe(await readFile(join(pin, 'tool-schemas.expected.json'), 'utf8'))
    if (MODE === 'record') await recordFixture(scaffold, sessionId, FIXTURE)
  } finally { try { await scaffold.close() } finally { vi.useRealTimers() } }
})
