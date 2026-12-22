/** Replay retired personal commands against the shipped preset and verify Office activation. */
import { FiberState } from '@deepseek-ai/cordis'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { normalizedSystemPrompts, normalizedToolSchemas } from '@deepseek-ai/dsh-session-snapshot'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-plan-mode'
import { fixtureUserPrompts, launchWebScaffold, rawSessionLog, webSnapshotMode } from './scaffold.ts'
import { REPO_ROOT } from './support.ts'

it.skipIf(webSnapshotMode() === 'record').each(['tools', 'plan'] as const)(
  'replays personal %s and rejects retired commands without changing business records',
  async (scenario) => {
    const planReview = scenario === 'plan'
    const DIR = fileURLToPath(new URL(`../../../snapshots/web/true-north-personal-${scenario}`, import.meta.url))
    const FIXTURE = join(DIR, 'session.v4.jsonl')
    const scaffold = await launchWebScaffold({
      replayFixture: FIXTURE,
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
      await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'true-north-tools-test', model: 'personal-tools' })
      const { sessionId } = await scaffold.ctx.sessionController.create({ cwd: scaffold.workspaceCwd })
      const agent = scaffold.ctx.agents.get(sessionId)
      if (!agent) throw new Error('Personal replay has no Agent')
      expect(scaffold.ctx.agentPresets.serviceFor(agent, 'planMode')).toBeUndefined()
      const prompt = fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]!
      agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
      await agent.whenIdle()
      const raw = rawSessionLog(agent.session), context = { sessionIds: [String(sessionId)], cwd: scaffold.workspaceCwd }
      const schemas = normalizedToolSchemas(raw, context), prompts = normalizedSystemPrompts(raw, context)
      const names = schemas[0]?.map(tool => (tool as { name: string }).name)
      expect(names).toEqual(expect.arrayContaining([
        'skill', 'search_goals', 'suggest_growth_goal', 'suggest_growth_task', 'suggest_todo', 'suggest_repeat_todo', 'suggest_habit',
      ]))
      for (const tool of ['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit', 'exit_plan_mode',
        'bash', 'read', 'write', 'edit', 'apply_patch', 'subagent', 'subagent_fork', 'workflow', 'todo_write',
        'create_goal', 'get_goal', 'update_goal', 'plugin_manager', 'plugin_market', 'office_render', 'office_convert', 'office_recalculate'])
        expect(names).not.toContain(tool)
      expect(prompts[0]).toContain('personal-affairs assistant')
      expect(prompts[0]).toContain('a generated suggestion is not permission to write business records')
      expect(prompts[0]).toContain('Standard or PTC coding preset')
      expect(prompts[0]).not.toContain('You are DeepSeek Harness')
      expect(prompts[0]).not.toContain('You are in plan mode')
      const events = agent.session.snapshotEvents()
      expect(events.some(event => event.type === 'plan/mode' || event.type === 'business/proposal')).toBe(false)
      const results = events.filter(event => event.type === 'tool/result')
      expect(results).toHaveLength(planReview ? 1 : 2)
      const retired = planReview ? 'exit_plan_mode' : 'schedule_list'
      expect(results[0]?.data).toMatchObject({
        error: { name: 'ToolNotFoundError', code: 'UNKNOWN_TOOL' },
        message: { isError: true, content: [{ type: 'text', text: `Error: unknown tool "${retired}"` }] },
      })
      if (!planReview) {
        expect(results[1]?.data.message).toMatchObject({ toolCallId: 'load-office-skill', isError: false })
        expect(schemas.at(-1)?.map(tool => (tool as { name: string }).name))
          .toEqual(expect.arrayContaining(['office_render', 'office_convert', 'office_recalculate']))
      }
      expect(await scaffold.ctx.schedule.catalog()).toEqual([])
    } finally {
      await scaffold.close()
    }
  },
)
