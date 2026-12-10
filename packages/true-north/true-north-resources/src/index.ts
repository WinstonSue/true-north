/** Original business resources use the native scoped MCP provider and existing resource tools. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-mcp-resources'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import { expenseAdapter, growthAdapter, inventoryAdapter, libraryAdapter, travelAdapter } from './adapters.ts'
import { RESOURCE_SERVER, TrueNorthResourceProvider } from './provider.ts'

export const name = 'true-north-resources'
export const inject = ['mcpResources']
/** Complete-response and per-discovery-page policy, independent of domain mutation settings. */
export interface Config {
  /** Maximum records considered in one discovery response, including omitted records. */
  pageSize: number
  /** Maximum UTF-8 bytes of the complete model text, including native MCP attribution. */
  maxOutputBytes: number
}
export const Config: schema<Config> = schema.object({
  pageSize: schema.number().min(1).step(1).default(50),
  maxOutputBytes: schema.number().min(1024).step(1).default(16384),
})

/**
 * Register one scope-local MCP server and attach only the available original resource domains.
 * @param ctx - Owner of MCP registration and optional domain dependency lifetimes.
 * @param config - Validated discovery and complete model-output limits.
 */
export function apply(ctx: Context, config: Config): void {
  const provider = new TrueNorthResourceProvider(config)
  ctx.inject(['trueNorthGrowth'], (scope) => {
    scope.effect(
      () => provider.attach('growth', growthAdapter(scope.trueNorthGrowth)),
      'resources: Growth read lifetime',
    )
  })
  ctx.inject(['trueNorthExpense'], (scope) => {
    scope.effect(
      () => provider.attach('expense', expenseAdapter(scope.trueNorthExpense)),
      'resources: Expense read lifetime',
    )
  })
  ctx.inject(['trueNorthInventory'], (scope) => {
    scope.effect(
      () => provider.attach('inventory', inventoryAdapter(scope.trueNorthInventory)),
      'resources: Inventory read lifetime',
    )
  })
  ctx.inject(['trueNorthLibrary'], (scope) => {
    scope.effect(
      () => provider.attach('library', libraryAdapter(scope.trueNorthLibrary)),
      'resources: Library read lifetime',
    )
  })
  ctx.inject(['trueNorthTravel'], (scope) => {
    scope.effect(
      () => provider.attach('travel', travelAdapter(scope.trueNorthTravel)),
      'resources: Travel read lifetime',
    )
  })
  ctx.effect(function* () {
    yield ctx.mcpResources.register(RESOURCE_SERVER, {
      request: (request, execution) => provider.request(request, execution.signal),
    })
    yield () => provider.close()
  }, 'resources: drain current reads before removing MCP registration')
}
