/** Coding preset policy isolates personal-affairs tools from coding presets without failing on absent tools. */
import { Context } from '@deepseek-ai/cordis'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRegistry, { defineTool } from '@deepseek-ai/dsh-tools'
import { expect, it } from 'vitest'
import * as codingPolicy from '../src/coding-preset-policy.ts'

it('hides mounted True North business tools from coding presets while keeping coding tools visible', async () => {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRegistry)
  const makeTool = (toolName: string) =>
    defineTool({
      name: toolName,
      description: `Test ${toolName}`,
      parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: async () => 'ok',
    })
  const personalTools = ['read_expenses', 'suggest_todo', 'suggest_growth_goal', 'suggest_growth_task', 'suggest_repeat_todo', 'suggest_habit']
  for (const name of personalTools) ctx.tools.register(makeTool(name))
  ctx.tools.register(makeTool('bash'))

  let codingScope!: Scope
  const scopeKey = { kind: 'preset', id: 'standard' }
  await ctx.plugin(
    Object.assign(
      (inner: Context) => {
        codingScope = createScope(inner, scopeKey)
      },
      { inject: ['tools', 'systemPrompt'] as const },
    ),
  )
  await codingScope.ctx.plugin(codingPolicy)

  expect(ctx.tools.get('bash', scopeKey)).toBeDefined()
  for (const name of personalTools) {
    expect(ctx.tools.get(name, scopeKey)).toBeUndefined()
    expect(ctx.tools.get(name)).toBeDefined()
  }

  await ctx.fiber.dispose()
})
