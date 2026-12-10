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
  ctx.tools.register(makeTool('read_expenses'))
  ctx.tools.register(makeTool('suggest_todo'))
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
  expect(ctx.tools.get('read_expenses', scopeKey)).toBeUndefined()
  expect(ctx.tools.get('suggest_todo', scopeKey)).toBeUndefined()
  // Personal/global scope still retains the business tools.
  expect(ctx.tools.get('read_expenses')).toBeDefined()
  expect(ctx.tools.get('suggest_todo')).toBeDefined()

  await ctx.fiber.dispose()
})
