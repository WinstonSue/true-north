/** Client-authored confirmation pairs and field drafts retain independent identities. */
import { expect, it } from 'vitest'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import {
  addStep,
  confirmationFor,
  connect,
  emptyGraph,
  insertionTargets,
  insertStep,
  layout,
  orderedSteps,
  readField,
  removeBinding,
  removeConditions,
  removeStep,
  replaceCommand,
  replaceStart,
  restoreConfirmationInput,
  selectableCommand,
  setInput,
  writeField,
} from '../src/client/editor-model.ts'
import { createWorkflowStore } from '../src/client/store.ts'

const command = 'expense.createTransaction' as W.WorkflowContributionId
const workspace = 'expense.draftTransaction' as W.WorkflowContributionId
const catalog: W.WorkflowCatalogSnapshot = {
  commands: { [command]: { inputSchema: {} } },
  events: {},
  templates: {},
  resources: {},
  workspaces: { [workspace]: { inputSchema: {}, producesCommand: command } },
}

const replacement = 'test.replacement' as W.WorkflowContributionId
const replacementCatalog: W.WorkflowCatalogSnapshot = {
  ...catalog,
  commands: {
    ...catalog.commands,
    [replacement]: { inputSchema: {}, readOnly: true },
    'test.selfInverse': { inputSchema: {}, compensate: 'test.selfInverse' as W.WorkflowContributionId },
  },
}

it('appends after a terminal action and keeps legacy conditions and review pairs out of insertion', () => {
  const graph = addStep(emptyGraph(), workspace, 'workspace', catalog)
  graph.edges[0]!.condition = false
  const input = { kind: 'command', contributionId: replacement } as const
  expect(insertionTargets(graph, 'start', replacementCatalog)).toEqual([])
  expect(insertStep(graph, 'start', graph.edges[0]!.key, input, replacementCatalog)).toBeNull()
  expect(insertStep(graph, 'step1', graph.edges[1]!.key, input, replacementCatalog)).toBeNull()
  const result = insertStep(graph, 'step2', '', input, replacementCatalog)
  expect(result?.selected).toBe('step3')
  const next = result!.graph
  expect(next.edges).toEqual([...graph.edges, { key: 'edge3', from: 'step2', to: 'step3' }])
  expect(next.bindings).toEqual(graph.bindings)
  expect(orderedSteps({ ...next, nodes: [...next.nodes].reverse() }).map(node => node.key))
    .toEqual(['step1', 'step2', 'step3'])
})

it('replaces an independent capability without carrying its fixed input or related bindings', () => {
  const graph = addStep(addStep(emptyGraph(), command, 'command', catalog), command, 'command', catalog)
  graph.nodes[0]!.config = { amount: 12.3 }
  graph.bindings = [
    { from: 'event.payload.amount', to: 'nodes.step1.input.amount' },
    { from: 'nodes.step1.output.id', to: 'nodes.step2.input.id' },
    { from: 'nodes.step1.resource.uri', to: 'nodes.step2.input.uri' },
    { from: 'event.payload.currency', to: 'nodes.step2.input.currency' },
  ]
  graph.layout = { positions: { step1: { x: 1, y: 2 } } }
  const next = replaceCommand(graph, 'step1', replacement, replacementCatalog)
  expect(next.nodes[0]).toEqual({ key: 'step1', kind: 'command', contributionId: replacement, config: {} })
  expect(next.nodes[1]).toBe(graph.nodes[1])
  expect(next.edges).toBe(graph.edges)
  expect(next.layout).toBe(graph.layout)
  expect(next.bindings).toEqual([graph.bindings[3]])
  expect(graph.nodes[0]?.config).toEqual({ amount: 12.3 })
  expect(replaceCommand(next, 'step1', replacement, replacementCatalog)).toBe(next)
  expect(replaceCommand(graph, 'step1', 'test.selfInverse' as W.WorkflowContributionId, replacementCatalog)).toBe(graph)
  expect(selectableCommand(command, replacementCatalog)).toBe(false)
  expect(selectableCommand(replacement, replacementCatalog)).toBe(true)
})

it('retains an unchanged trigger and discards the former payload assignments when switching events', () => {
  const graph = addStep(emptyGraph(), command, 'command', catalog)
  graph.start = { eventContributionId: 'test.first' as W.WorkflowContributionId, filter: { amount: 1 } }
  graph.bindings = [
    { from: 'event.payload.amount', to: 'nodes.step1.input.amount' },
    { from: 'nodes.previous.output.id', to: 'nodes.step1.input.id' },
  ]
  expect(replaceStart(graph, graph.start.eventContributionId)).toBe(graph)
  const next = replaceStart(graph, 'test.second' as W.WorkflowContributionId)
  expect(next.start).toEqual({ eventContributionId: 'test.second' })
  expect(next.bindings).toEqual([graph.bindings[1]])
  expect(next.nodes).toBe(graph.nodes)
})

it('restores only an exclusive declared confirmation pair and removes conflicting input assignments', () => {
  const graph = addStep(emptyGraph(), workspace, 'workspace', catalog)
  graph.nodes[1]!.config = { amount: 999 }
  graph.bindings.push(
    { from: 'event.payload.amount', to: 'nodes.step2.input.amount' },
    { from: 'nodes.step2.output.id', to: 'nodes.later.input.id' },
  )
  expect(confirmationFor(graph, 'step2', catalog)?.key).toBe('step1')
  expect(replaceCommand(graph, 'step2', replacement, replacementCatalog)).toBe(graph)
  const restored = restoreConfirmationInput(graph, 'step2', catalog)
  expect(restored.nodes[1]?.config).toEqual({})
  expect(restored.bindings).toEqual([graph.bindings[2], { from: 'nodes.step1.output', to: 'nodes.step2.input' }])
  const joined = { ...graph, edges: [...graph.edges, { key: 'other', from: 'start', to: 'step2' }] }
  expect(confirmationFor(joined, 'step2', catalog)).toBeUndefined()
  expect(restoreConfirmationInput(joined, 'step2', catalog)).toBe(joined)
})

it('clears duplicate or orphan assignments explicitly and removes conditions without disconnecting steps', () => {
  const graph = addStep(emptyGraph(), command, 'command', catalog)
  const orphan = { from: 'nodes.gone.output', to: 'nodes.step1.input' }
  graph.bindings = [orphan, { ...orphan }, { from: 'event.payload.amount', to: 'nodes.step1.input.amount' }]
  graph.edges[0]!.condition = false
  expect(removeBinding(graph, orphan).bindings).toEqual([graph.bindings[2]])
  const next = removeConditions(graph)
  expect(next.edges).toEqual([{ key: graph.edges[0]!.key, from: 'start', to: 'step1' }])
  expect(next.bindings).toBe(graph.bindings)
  expect(graph.edges[0]?.condition).toBe(false)
})

it('does not delete an unsupported downstream node as a confirmation command', () => {
  const graph = addStep(emptyGraph(), workspace, 'workspace', catalog)
  graph.nodes[1]!.kind = 'event'
  expect(removeStep(graph, 'step1').nodes.map(value => value.key)).toEqual(['step2'])
})

it('adds a confirmation with one paired action and removes their bindings together', () => {
  const graph = addStep(emptyGraph(), workspace, 'workspace', catalog)
  expect(graph.nodes.map(node => node.kind)).toEqual(['workspace', 'command'])
  expect(graph.edges).toMatchObject([
    { from: 'start', to: 'step1' },
    { from: 'step1', to: 'step2' },
  ])
  expect(graph.bindings).toEqual([{ from: 'nodes.step1.output', to: 'nodes.step2.input' }])
  const next = removeStep(graph, 'step2')
  expect(next.nodes).toEqual([])
  expect(next.edges).toEqual([])
  expect(next.bindings).toEqual([])
  expect(graph.nodes).toHaveLength(2)
})

it('replaces overlapping assignments while retaining unrelated inputs and preventing prototype paths', () => {
  const original = addStep(emptyGraph(), command, 'command', catalog)
  const fixed = setInput(original, 'step1', 'details.amount', 'fixed', 12.3)
  expect(readField(fixed.nodes[0]?.config ?? {}, 'details.amount')).toBe(12.3)
  const bound = setInput(fixed, 'step1', 'details', 'source', 'event.payload')
  expect(readField(bound.nodes[0]?.config ?? {}, 'details')).toBeUndefined()
  expect(bound.bindings).toEqual([{ from: 'event.payload', to: 'nodes.step1.input.details' }])
  const child = setInput(bound, 'step1', 'details.amount', 'source', 'nodes.before.output.amount')
  expect(child.bindings).toEqual([{ from: 'nodes.before.output.amount', to: 'nodes.step1.input.details.amount' }])
  const fields = { safe: 1 }
  expect(writeField(fields, '__proto__.polluted', 1)).toBe(fields)
  expect(readField(fields, 'constructor.name')).toBeUndefined()
})

it('keeps incomplete drafts placeable and does not change graph execution dependencies', () => {
  const graph = addStep(addStep(emptyGraph(), workspace, 'workspace', catalog), command, 'command', catalog)
  const arranged = layout(graph)
  expect(arranged.nodes).toBe(graph.nodes)
  expect(arranged.edges).toBe(graph.edges)
  expect(arranged.bindings).toBe(graph.bindings)
  expect(Object.keys(arranged.layout?.positions ?? {})).toEqual(['start', 'step1', 'step2', 'step3'])
  expect((arranged.layout?.positions?.step2?.x ?? 0) > (arranged.layout?.positions?.step1?.x ?? 0)).toBe(true)
})

it('centers fan-out branches around start, keeps chains level and shifts downstream nodes on inline insertion', () => {
  const linear = addStep(emptyGraph(), workspace, 'workspace', catalog)
  const arrangedLinear = layout(linear)
  expect(arrangedLinear.layout?.positions?.start?.y).toBe(arrangedLinear.layout?.positions?.step1?.y)
  expect(arrangedLinear.layout?.positions?.step1?.y).toBe(arrangedLinear.layout?.positions?.step2?.y)

  let fanout = emptyGraph()
  fanout = addStep(fanout, replacement, 'command', replacementCatalog)
  fanout = connect(addStep(fanout, replacement, 'command', replacementCatalog), 'start', 'step2')
  fanout = connect(addStep(fanout, replacement, 'command', replacementCatalog), 'start', 'step3')
  const arrangedFanout = layout(fanout)
  const pos = arrangedFanout.layout?.positions ?? {}
  expect(pos.step2?.y).toBe(pos.start?.y)
  expect((pos.start?.y ?? 0) - (pos.step1?.y ?? 0)).toBe((pos.step3?.y ?? 0) - (pos.start?.y ?? 0))

  const positioned: W.WorkflowDefinitionGraph = {
    ...addStep(emptyGraph(), replacement, 'command', replacementCatalog),
    layout: { positions: { start: { x: 40, y: 160 }, step1: { x: 284, y: 160 } } },
  }
  const inserted = insertStep(
    positioned,
    'start',
    positioned.edges[0]!.key,
    { kind: 'command', contributionId: replacement },
    replacementCatalog,
  )
  const nextPos = inserted?.graph.layout?.positions ?? {}
  expect(nextPos.step2?.y).toBe(160)
  expect(nextPos.step1?.y).toBe(160)
  expect((nextPos.step1?.x ?? 0)).toBeGreaterThan((nextPos.step2?.x ?? 0) + 212)
})

it('retains invalid raw text and stable creation identity across navigation and entry remounts', () => {
  const store = createWorkflowStore().create()
  store.actions.open(null)
  const id = store.getSnapshot().draft?.createId
  store.actions.raw('step:amount', { canonical: '1', raw: '1e', error: true })
  store.actions.tab('runs')
  store.actions.open(null)
  expect(store.getSnapshot().draft?.createId).toBe(id)
  expect(store.getSnapshot().draft?.raw['step:amount']).toEqual({ canonical: '1', raw: '1e', error: true })
})

it('retains exact unacknowledged confirmation across navigation until a known settlement', () => {
  const store = createWorkflowStore().create()
  const workspace: W.WorkflowWorkspace = {
    id: 'review' as W.WorkflowWorkspaceId,
    planId: 'plan' as W.WorkflowPlanId,
    nodeKey: 'step1',
    contributionId: 'expense.draftTransaction' as W.WorkflowContributionId,
    commandId: command,
    revision: 2,
    state: { amount: 1 },
    status: 'open',
    adoptKey: 'adopt' as W.WorkflowCommandKey,
    submittedInput: null,
    attemptId: null,
    openedAt: null,
    adoptedAt: null,
    lastResult: null,
  }
  store.actions.workspace(workspace)
  const fields = { amount: 15.5, currency: 'USD' }
  store.actions.workspaceFields(workspace.id, { ...fields })
  store.actions.submitWorkspace(workspace.id, fields)
  fields.amount = 99
  store.actions.tab('definitions')
  store.actions.workspace(workspace)
  store.actions.workspaceFields(workspace.id, { amount: 999 })
  store.actions.reloadWorkspace({ ...workspace, revision: 3, state: { amount: 999 } })
  store.actions.submitWorkspace(workspace.id, { amount: 999 })
  expect(store.getSnapshot().workspaceDrafts[workspace.id]?.submission).toEqual({
    revision: 2,
    fields: { amount: 15.5, currency: 'USD' },
  })
  store.actions.settleWorkspace(workspace.id)
  store.actions.reloadWorkspace({ ...workspace, revision: 3, state: { amount: 7 } })
  expect(store.getSnapshot().workspaceDrafts[workspace.id]).toMatchObject({
    revision: 3,
    fields: { amount: 7 },
    submission: null,
  })
})
