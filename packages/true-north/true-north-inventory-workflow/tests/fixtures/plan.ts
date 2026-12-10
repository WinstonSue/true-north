/** A real resource update starts a native four-action inventory plan. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type { InventoryCommandId } from '@deepseek-ai/dsh-true-north-inventory/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

const contribution = (id: string) => brandString<W.WorkflowContributionId>(`inventory.${id}`)
/** @returns the approved graph whose three stock writes all bind to its own created item. */
export function inventoryGraph(): W.WorkflowDefinitionGraph {
  return {
    schemaVersion: 1,
    start: { eventContributionId: contribution('itemUpdated') },
    rollbackPolicy: 'confirmThenCompensate',
    nodes: [
      {
        key: 'create',
        kind: 'command',
        contributionId: contribution('createItem'),
        config: { name: 'Plan stock', quantity: 5, locationName: 'Plan shelf' },
      },
      {
        key: 'receive',
        kind: 'command',
        contributionId: contribution('recordInbound'),
        config: { quantity: 2, locationName: 'Plan shelf' },
      },
      {
        key: 'issue',
        kind: 'command',
        contributionId: contribution('recordOutbound'),
        config: { quantity: 1, locationName: 'Plan shelf' },
      },
      {
        key: 'count',
        kind: 'command',
        contributionId: contribution('adjustStock'),
        config: { targetQuantity: 4, locationName: 'Plan shelf' },
      },
    ],
    edges: [
      { key: 's-c', from: 'start', to: 'create' },
      { key: 'c-r', from: 'create', to: 'receive' },
      { key: 'r-i', from: 'receive', to: 'issue' },
      { key: 'i-c', from: 'issue', to: 'count' },
    ],
    bindings: ['receive', 'issue', 'count'].map(key => ({
      from: 'nodes.create.output.id',
      to: `nodes.${key}.input.itemId`,
    })),
  }
}
/**
 * @param ctx - Real native inventory, provider and business Workflow composition.
 * @returns the completed plan after actual source-outbox delivery.
 */
export async function startInventoryPlan(ctx: Context): Promise<W.WorkflowPlan> {
  const anchor = await ctx.trueNorthInventory.execute(
    { kind: 'createItem', input: { name: 'Trigger owner' } },
    brandString<InventoryCommandId>('plan-trigger-owner'),
  )
  if (anchor.status !== 'applied') throw new Error('Expected the actual trigger owner')
  const item = (await ctx.trueNorthInventory.snapshot()).items.find(row => row.id === anchor.output.id)
  if (!item) throw new Error('Expected persisted trigger owner metadata')
  const definition = await ctx.trueNorthWorkflow.createDefinition({
    title: 'Reviewed stock changes',
    graph: inventoryGraph(),
  })
  if (definition.status !== 'updated') throw new Error(`Expected a valid graph: ${JSON.stringify(definition)}`)
  const published = await ctx.trueNorthWorkflow.publishDefinition(definition.value.id, definition.value.revision)
  if (published.status !== 'updated') throw new Error(`Expected published capabilities: ${JSON.stringify(published)}`)
  const associated = await ctx.trueNorthWorkflow.associate({
    owner: { namespace: 'inventory', kind: 'item', id: brandString<W.WorkflowOwnerResourceId>(item.id) },
    expectedRevision: null,
    definitionId: definition.value.id,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
    enabled: true,
  })
  if (associated.status !== 'updated') throw new Error('Expected the reviewed item association')
  const lifetime = new AbortController(),
    watch = ctx.trueNorthWorkflow.watch(lifetime.signal)[Symbol.asyncIterator]()
  try {
    await watch.next()
    const changed = await ctx.trueNorthInventory.execute(
      {
        kind: 'updateItem',
        id: item.id,
        expectedRevision: item.revision,
        input: { note: 'Trigger the reviewed workflow' },
      },
      brandString<InventoryCommandId>('plan-trigger-update'),
    )
    if (changed.status !== 'applied') throw new Error('Expected an actual source metadata change')
    for (;;) {
      const view = await watch.next()
      if (view.done) throw new Error('Workflow observation ended before execution completed')
      const plan = view.value.plans[0]
      if (plan?.status === 'completed') return plan
      if (plan && ['conflict', 'blocked_plugin', 'result_unknown', 'partial'].includes(plan.status))
        throw new Error(`The native inventory plan stopped: ${JSON.stringify(view.value.tickets)}`)
    }
  } finally {
    lifetime.abort()
    await watch.return?.()
  }
}
