/** The personal product replays Native tools, plan approval and Skill-gated Office activation. */
import { FiberState } from '@deepseek-ai/cordis'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizedSystemPrompts,
  normalizedToolSchemas } from '@deepseek-ai/dsh-session-snapshot'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-plan-mode'
import type {} from '@deepseek-ai/dsh-user-questions'
import { fixtureUserPrompts, launchWebScaffold, rawSessionLog, recordFixture, webSnapshotMode } from './scaffold.ts'
import { REPO_ROOT } from './support.ts'

const MODE = webSnapshotMode()

class PersonalToolsAdapter extends LlmAdapter {
  private request = 0
  constructor(private readonly planReview = false) { super() }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  override async *stream(): AsyncIterable<StreamChunk> {
    const step = this.request++
    if (step < (this.planReview ? 1 : 2)) {
      const id = ToolCallId(this.planReview ? 'review-personal-plan' : step === 0 ? 'list-personal-schedules' : 'load-office-skill')
      const name = this.planReview ? 'exit_plan_mode' : step === 0 ? 'schedule_list' : 'skill'
      const args = this.planReview ? JSON.stringify({ plan: '# Personal review plan\n\nRead records and submit business suggestions for human confirmation.' }) : step === 0 ? '{}' : JSON.stringify({ name: 'office' })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = 'There are no scheduled tasks. Office guidance is loaded; business changes require your review.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it.each(['tools', 'plan'] as const)('replays personal %s with the restored product composition', async (scenario) => {
  const planReview = scenario === 'plan'
  const DIR = fileURLToPath(new URL(`../../../snapshots/web/true-north-personal-${scenario}`, import.meta.url))
  const FIXTURE = join(DIR, 'session.v4.jsonl')
  const scaffold = await launchWebScaffold({
    ...(MODE === 'record' ? {} : { replayFixture: FIXTURE }),
    compareReplaySession: true,
    replayProviders: [{ id: 'true-north-tools-test', name: 'Schedule fixture', models: [{ id: 'personal-tools' }] }],
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  try {
    const roster = await scaffold.ctx.agentPresets.list()
    expect(roster.map(row => row.id).sort()).toEqual(['minimal', 'personal', 'ptc', 'standard', 'workflow-conflict'])
    for (const preset of roster) expect(preset.broken).toBeUndefined()
    const rows = [...scaffold.ctx.loader.entries()]
    for (const id of ['ui-goal', 'ui-plan', 'ui-jobs', 'ui-agent-team', 'ui-subagent', 'ui-settings-subagent',
      'ui-sidebar-files', 'ui-sidebar-terminal', 'ui-settings-shell', 'workspace-changes', 'ui-deliverables',
      'ui-message-feedback', 'command-feedback', 'ui-agent-preset', 'entry-customization']) {
      expect(rows.find(row => row.options.id === id)?.fiber?.state, id).toBe(FiberState.ACTIVE)
    }
    for (const id of ['ui-plugin-manager', 'ui-settings-plugin-inventory', 'ui-settings-plugins', 'ui-cordis', 'preset-cordis',
      'ui-settings-account', 'ui-account-notifications', 'desktop-product-telemetry', 'product-analytics',
      'session-log-deepseek', 'session-telemetry-otel', 'ui-brand-official']) {
      expect(rows.find(row => row.options.id === id)?.disabled, id).toBe(true)
    }
    for (const preset of scaffold.ctx.agentPresets.inspectCompositions()) {
      expect(preset.modules.some(row => /plugin-manager|plugin-market|cordis-tool/.test(row.moduleName))).toBe(false)
      expect(preset.leakedServices).toEqual([])
    }
    if (MODE === 'record') {
      scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['true-north-tools-test'], new PersonalToolsAdapter(planReview)))
    }
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'true-north-tools-test', model: 'personal-tools' })
    const { sessionId } = await scaffold.ctx.sessionController.create({ cwd: scaffold.workspaceCwd })
    const agent = scaffold.ctx.agents.get(sessionId)
    if (!agent) throw new Error('Personal schedule query has no Agent')
    const planMode = scaffold.ctx.agentPresets.serviceFor(agent, 'planMode')
    if (planReview) {
      if (!planMode) throw new Error('Personal preset has no plan-mode service')
      planMode.set(agent, true)
      scaffold.ctx.on('user-questions/request', async (request) => {
        expect(request.questions[0]?.intent?.kind).toBe('plan-review')
        return { answers: [{ id: 'plan-review', selected: ['Approve'] }] }
      }, { global: true, prepend: true })
    }
    const prompt = MODE === 'record' ? planReview ? 'Plan a review of my records; submit the plan for approval before proceeding.' : 'List my scheduled tasks and load the Office skill. Do not change files or business records.' : fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]!
    agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
    await agent.whenIdle()
    const raw = rawSessionLog(agent.session), context = { sessionIds: [String(sessionId)], cwd: scaffold.workspaceCwd }
    const schemas = normalizedToolSchemas(raw, context), prompts = normalizedSystemPrompts(raw, context)
    const names = schemas[0]?.map(tool => (tool as { name: string }).name)
    expect(names).toEqual(expect.arrayContaining(['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit']))
    expect(names).toEqual(expect.arrayContaining(['bash', 'read', 'write', 'edit', 'apply_patch', 'skill', 'subagent', 'subagent_fork', 'workflow', 'todo_write', 'create_goal', 'get_goal', 'update_goal']))
    expect(names).not.toContain('plugin_manager')
    expect(names).not.toContain('plugin_market')
    expect(names).not.toContain('office_render')
    if (planReview) {
      expect(names).toContain('exit_plan_mode')
      expect(prompts[0]).toContain('You are in plan mode')
      expect(planMode?.get(agent).active).toBe(false)
    } else {
      expect(schemas.at(-1)?.map(tool => (tool as { name: string }).name))
        .toEqual(expect.arrayContaining(['office_render', 'office_convert', 'office_recalculate']))
    }
    expect(prompts[0]).toContain('personal-affairs assistant')
    expect(prompts[0]).toContain('a generated suggestion is not permission to write business records')
    expect(schemas[0]?.find(tool => (tool as { name: string }).name === 'skill')).toBeDefined()
    expect(prompts[0]).not.toContain('You are DeepSeek Harness')
    expect(prompts[0]).toContain("Only create or modify scheduled tasks at the user's explicit request")
    const results = agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(planReview ? 1 : 2)
    expect(JSON.stringify(results[0]?.data.message.content)).toContain(planReview ? 'Plan approved' : 'items')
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
