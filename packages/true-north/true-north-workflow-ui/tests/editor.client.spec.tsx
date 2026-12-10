// @vitest-environment jsdom
/** Draft repair and metadata remain independent of business execution and selection-local field modes. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { Editor } from '../src/client/Editor.tsx'
import { SchemaFields } from '../src/client/SchemaFields.tsx'
import { createWorkflowStore } from '../src/client/store.ts'
import { addStep, connect, emptyGraph } from '../src/client/editor-model.ts'
import { CATALOG_NODE_MIME } from '../src/client/catalog-drag.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
type Props = Parameters<typeof Editor>[0]
const book = 'test.book' as W.WorkflowContributionId
const alternative = 'test.alternative' as W.WorkflowContributionId
const review = 'test.review' as W.WorkflowContributionId
const inputSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: { amount: { type: 'number', title: 'test.amount' } },
  required: ['amount'],
}
const catalog: W.WorkflowCatalogSnapshot = {
  events: { 'test.ready': { nameKey: 'test.ready', payloadSchema: inputSchema } },
  commands: {
    [book]: {
      nameKey: 'test.book',
      inputSchema,
      outputSchema: { type: 'object', properties: { id: { type: 'string', title: 'test.id' } }, required: ['id'] },
      compensate: 'test.undo' as W.WorkflowContributionId,
    },
    [alternative]: {
      nameKey: 'test.alternative',
      inputSchema: { type: 'object', properties: { flag: { type: 'boolean' } } },
      readOnly: true,
    },
    'test.undo': { nameKey: 'test.undo', inputSchema: {} },
  },
  workspaces: { [review]: { nameKey: 'test.review', inputSchema, producesCommand: book } },
  templates: {},
  resources: {},
}
function fixture(graph: W.WorkflowDefinitionGraph) {
  const store = createWorkflowStore().create()
  store.actions.open(null)
  store.actions.draft({ ...store.getSnapshot().draft!, graph })
  store.actions.select(graph.nodes[0]?.key ?? 'start')
  const labels: Record<string, string> = {
    'test.amount': 'Amount',
    'test.id': 'Receipt id',
    'test.ready': 'Receipt updated',
    'test.book': 'Book transaction',
    'test.undo': 'Delete transaction',
    'test.alternative': 'Different action',
    'test.review': 'Review transaction',
  }
  function unused(): never {
    throw new Error('Draft authoring does not invoke this action')
  }
  const props: Props = {
    schedule: () => {},
    renderFactorySlot: () => null,
    renderSlot: () => null,
    snapshot: {
      catalog,
      recoveryProblem: null,
      definitions: [],
      compositions: [],
      associations: [],
      plans: [],
      nodes: [],
      workspaces: [],
      tickets: [],
      events: [],
      deliveryProblems: [],
    },
    t: makeTranslate(en),
    label: (key, fallback) => (key ? (labels[key] ?? fallback) : fallback),
    useLocalization: bindSnapshotSelector({
      getSnapshot: () => ({ active: 'en', revision: 1 }),
      subscribe: () => () => {},
    }),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    saveComposition: unused,
    activateComposition: unused,
    create: vi.fn(),
    save: vi.fn(),
    publish: vi.fn(),
    validate: unused,
    connection: unused,
    sources: unused,
    associate: unused,
    saveWorkspace: unused,
    confirm: unused,
    investigate: unused,
    resolve: unused,
    rollback: unused,
    detach: unused,
    recover: unused,
    retryDelivery: unused,
    openEventResource: unused,
  }
  return { store, props }
}
function unchangedBusiness(props: Props): void {
  expect(props.create).not.toHaveBeenCalled()
  expect(props.save).not.toHaveBeenCalled()
  expect(props.publish).not.toHaveBeenCalled()
}

it('offers event, confirmation and action drags while preserving click-to-add and refusing unavailable palette entries', () => {
  const { store, props } = fixture(emptyGraph())
  render(<Editor {...props} />)
  const palette = within(screen.getByRole('complementary', { name: en.palette }))
  expect(palette.queryByRole('button', { name: 'Receipt updated' })).toBeNull()
  const search = palette.getByRole('searchbox', { name: en.catalogSearch })
  fireEvent.change(search, { target: { value: 'TEST.READY' } })
  expect(palette.getByRole('button', { name: 'Receipt updated' })).toBeDefined()
  expect(palette.queryByRole('region', { name: en.catalogReviews })).toBeNull()
  fireEvent.change(search, { target: { value: 'different ACTION' } })
  expect(palette.getByRole('button', { name: 'Different action' })).toBeDefined()
  fireEvent.change(search, { target: { value: '' } })
  for (const name of [en.catalogEvents, en.catalogReviews, en.catalogActions])
    fireEvent.click(palette.getByRole('button', { name }))
  for (const [name, kind, id] of [
    ['Receipt updated', 'event', 'test.ready'],
    ['Review transaction', 'workspace', review],
    ['Different action', 'command', alternative],
  ] as const) {
    const wrapper = palette.getByRole('button', { name }).closest('[draggable]')
    if (!(wrapper instanceof HTMLElement)) throw new Error('The palette drag source is missing')
    expect(wrapper.draggable).toBe(true)
    const transfer = { effectAllowed: 'none', setData: vi.fn() }
    fireEvent.dragStart(wrapper, { dataTransfer: transfer })
    expect(transfer.effectAllowed).toBe('copy')
    expect(transfer.setData).toHaveBeenCalledExactlyOnceWith(
      CATALOG_NODE_MIME,
      JSON.stringify({ kind, contributionId: id }),
    )
  }
  const unavailable = palette.getByRole<HTMLButtonElement>('button', { name: 'Delete transaction' })
  expect(unavailable.disabled).toBe(true)
  expect(unavailable.closest('[draggable]')?.getAttribute('draggable')).toBe('false')
  expect(store.getSnapshot().draft?.graph.nodes).toHaveLength(0)
  fireEvent.click(palette.getByRole('button', { name: 'Different action' }))
  expect(store.getSnapshot().draft?.graph.nodes).toEqual([
    { key: 'step1', kind: 'command', contributionId: alternative, config: {} },
  ])
  expect(store.getSnapshot().selectedNode).toBe('step1')
  unchangedBusiness(props)
})

function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const target = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
    .filter(item => item.getAttribute('title') === label || item.textContent === label)
    .at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

it('chooses a branch and commits the whole review pair only after every connection passes', async () => {
  const graph = connect(addStep(addStep(emptyGraph(), book, 'command', catalog), alternative, 'command', catalog), 'start', 'step2')
  graph.bindings = [{ from: 'event.amount', to: 'nodes.step1.input.amount' }]
  const { store, props } = fixture(graph)
  const connection = vi.fn<Props['connection']>().mockResolvedValue({ ok: true, value: null })
  connection.mockResolvedValueOnce({ ok: true, value: null })
    .mockResolvedValueOnce({ ok: true, value: 'invalid-workspace-pair' })
  render(<Editor {...props} connection={connection} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add step after Start event' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Add step after Start event' }))
  fireEvent.click(dialog.getByRole('button', { name: en.catalogReviews }))
  const entry = dialog.getByRole<HTMLButtonElement>('button', { name: 'Review transaction' })
  expect(entry.disabled).toBe(true)
  pickOption(dialog.getByRole('combobox', { name: en.chooseConnection }), 'Start event → Book transaction · step1')
  fireEvent.click(entry)
  await waitFor(() => { expect(dialog.getByRole('alert').textContent).toBe(en['issue.invalid-workspace-pair']) })
  expect(store.getSnapshot().draft?.graph).toEqual(graph)
  fireEvent.click(entry)
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  const edited = store.getSnapshot().draft?.graph
  expect(edited?.edges).toEqual(expect.arrayContaining([
    { key: 'edge1', from: 'start', to: 'step3' },
    { key: 'edge2', from: 'start', to: 'step2' },
    { key: 'edge3', from: 'step3', to: 'step4' },
    { key: 'edge4', from: 'step4', to: 'step1' },
  ]))
  expect(edited?.bindings).toEqual([...graph.bindings, { from: 'nodes.step3.output', to: 'nodes.step4.input' }])
  expect(store.getSnapshot().selectedNode).toBe('step3')
  expect(screen.queryByRole('button', { name: 'Add step after Review transaction' })).toBeNull()
  unchangedBusiness(props)
})

it('clears the replaced capability’s invalid field draft and related assignments while retaining other drafts', () => {
  const graph = addStep(addStep(emptyGraph(), book, 'command', catalog), book, 'command', catalog)
  graph.nodes[0]!.config = { amount: 12 }
  graph.nodes[1]!.config = { amount: 9 }
  graph.bindings = [{ from: 'nodes.step1.output.id', to: 'nodes.step2.input.id' }]
  const { store, props } = fixture(graph)
  store.actions.raw('step1:test.book:amount', { canonical: '12', raw: '1e', error: true })
  store.actions.raw('step2:test.book:amount', { canonical: '9', raw: '9', error: false })
  render(<Editor {...props} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(true)
  pickOption(screen.getByRole('combobox', { name: en.capability }), 'Different action')
  expect(store.getSnapshot().draft?.graph.nodes[0]).toMatchObject({ contributionId: alternative, config: {} })
  expect(store.getSnapshot().draft?.graph.nodes[1]?.config).toEqual({ amount: 9 })
  expect(store.getSnapshot().draft?.raw).toEqual({
    'step2:test.book:amount': { canonical: '9', raw: '9', error: false },
  })
  expect(store.getSnapshot().draft?.graph.bindings).toEqual([])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(false)
  expect(screen.getByText(en.readonly)).toBeDefined()
  unchangedBusiness(props)
})

it('does not carry an empty fixed-value editing mode between two steps with the same capability', () => {
  const graph = addStep(addStep(emptyGraph(), book, 'command', catalog), book, 'command', catalog)
  const { props } = fixture(graph)
  render(<Editor {...props} />)
  fireEvent.click(within(screen.getByRole('region', { name: en.configure })).getByRole('button', { name: en.fixed }))
  expect(screen.getByRole('textbox', { name: 'Amount' })).toBeDefined()
  fireEvent.click(
    within(screen.getByRole('region', { name: en.wizard })).getAllByRole('button', { name: 'Book transaction' })[1]!,
  )
  expect(screen.queryByRole('textbox', { name: 'Amount' })).toBeNull()
  unchangedBusiness(props)
})

it('restores the complete reviewed input, clears conflicting drafts and shows output and inverse metadata', () => {
  const graph = addStep(emptyGraph(), review, 'workspace', catalog)
  graph.nodes[1]!.config = { amount: 999 }
  const { props, store } = fixture(graph)
  store.actions.select('step2')
  store.actions.raw('step2:test.book:amount', { canonical: '999', raw: '1e', error: true })
  render(<Editor {...props} />)
  expect(screen.queryByRole('combobox', { name: en.capability })).toBeNull()
  expect(within(screen.getByRole('region', { name: en.outputs })).getByText('Receipt id')).toBeDefined()
  expect(screen.getByText('Compensation: Delete transaction')).toBeDefined()
  fireEvent.click(
    within(screen.getByRole('region', { name: en.bindings })).getByRole('button', { name: en.removeBinding }),
  )
  expect(store.getSnapshot().draft?.graph.bindings).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: en.restorePairBinding }))
  expect(store.getSnapshot().draft?.graph.nodes[1]?.config).toEqual({})
  expect(store.getSnapshot().draft?.graph.bindings).toEqual([{ from: 'nodes.step1.output', to: 'nodes.step2.input' }])
  expect(store.getSnapshot().draft?.raw).toEqual({})
  unchangedBusiness(props)
})

it('exposes draft-only filters, conditions and orphan bindings for explicit removal without disconnecting steps', () => {
  const graph = addStep(emptyGraph(), book, 'command', catalog)
  graph.start = { eventContributionId: 'test.ready' as W.WorkflowContributionId, filter: { amount: 1 } }
  graph.edges[0]!.condition = { amount: 1 }
  graph.bindings = [{ from: 'nodes.missing.output', to: 'nodes.missing.input' }]
  const { props, store } = fixture(graph)
  render(<Editor {...props} />)
  fireEvent.click(within(screen.getByRole('region', { name: en.wizard })).getByRole('button', { name: 'Receipt updated' }))
  fireEvent.click(screen.getByText(en.connections, { selector: 'summary' }))
  fireEvent.click(screen.getByText(en.bindings, { selector: 'summary' }))
  expect(screen.getByText(en.unsupportedFilter)).toBeDefined()
  expect(screen.getByText(en.unsupportedConditions)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.removeFilter }))
  fireEvent.click(screen.getByRole('button', { name: en.removeConditions }))
  fireEvent.click(
    within(screen.getByRole('region', { name: en.bindings })).getByRole('button', { name: en.removeBinding }),
  )
  expect(store.getSnapshot().draft?.graph.start.filter).toBeUndefined()
  expect(store.getSnapshot().draft?.graph.edges).toEqual([{ key: graph.edges[0]!.key, from: 'start', to: 'step1' }])
  expect(store.getSnapshot().draft?.graph.bindings).toEqual([])
  unchangedBusiness(props)
})

it('presents nested field paths without marking required children of an optional object as required outputs', () => {
  const schema: W.JsonSchemaObject = {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: ['string', 'null'], title: 'test.id' },
      details: { type: 'object', properties: { age: { type: 'integer' } }, required: ['age'] },
    },
  }
  render(
    <SchemaFields
      schema={schema}
      title={en.outputs}
      t={makeTranslate(en)}
      label={(key, fallback) => (key === 'test.id' ? 'Receipt id' : fallback)}
    />,
  )
  const rows = screen.getAllByRole('listitem')
  expect(rows.map(row => row.textContent)).toEqual([
    'Receipt ididText / NullRequired',
    'detailsdetailsObject',
    'details.agedetails.ageInteger',
  ])
})

it('allows removing an invalid extra confirmation connection and then protects its remaining valid pair', () => {
  const graph = addStep(addStep(emptyGraph(), review, 'workspace', catalog), book, 'command', catalog)
  graph.edges.push({ key: 'extra', from: 'step1', to: 'step3' })
  const { props, store } = fixture(graph)
  render(<Editor {...props} />)
  const connections = within(screen.getByRole('region', { name: en.connections }))
  expect(connections.getByText('step1 → step3')).toBeDefined()
  const remove = connections.getAllByRole<HTMLButtonElement>('button', { name: en.remove })
  expect(remove[2]?.disabled).toBe(false)
  fireEvent.click(remove[2]!)
  expect(store.getSnapshot().draft?.graph.edges.map(edge => edge.key)).toEqual(
    graph.edges.slice(0, 2).map(edge => edge.key),
  )
  expect(connections.getAllByRole<HTMLButtonElement>('button', { name: en.remove })[1]?.disabled).toBe(true)
  unchangedBusiness(props)
})

it('localizes imported defaults without rewriting keys or later user title edits', () => {
  const graph = emptyGraph()
  const { store, props } = fixture(graph)
  const key = brandString<W.WorkflowContributionId>('expense.todoCompleteExpenseConfirm')
  const imported: W.WorkflowDefinition = {
    id: brandString<W.WorkflowDefinitionId>('imported'),
    revision: 1,
    title: 'expense.template',
    description: 'expense.templateDescription',
    graph,
    status: 'published',
    currentVersion: 1,
    sourceTemplateKey: key,
    createdAt: '2026-11-13T00:00:00Z',
    updatedAt: '2026-11-13T00:00:00Z',
  }
  props.snapshot = {
    ...props.snapshot,
    definitions: [imported],
    catalog: {
      ...catalog,
      templates: {
        [key]: { nameKey: imported.title, descriptionKey: imported.description, graph },
      },
    },
  }
  let chinese = false
  props.label = (value, fallback) =>
    value === imported.title
      ? chinese
        ? '完成待办后记账'
        : 'Record spending after a to-do'
      : value === imported.description
        ? chinese
          ? '人工确认后才记账'
          : 'Requires human confirmation'
        : fallback
  store.actions.open(imported)
  const view = render(<Editor {...props} />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Record spending after a to-do')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.name }).value).toBe('Record spending after a to-do')
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.descriptionField }).value).toBe(
    'Requires human confirmation',
  )
  expect(store.getSnapshot().draft).toMatchObject({ title: imported.title, description: imported.description })
  chinese = true
  view.rerender(<Editor {...props} />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('完成待办后记账')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.name }).value).toBe('完成待办后记账')
  expect(store.getSnapshot().draft?.title).toBe(imported.title)
  fireEvent.change(screen.getByRole('textbox', { name: en.name }), { target: { value: 'My household receipts' } })
  chinese = false
  view.rerender(<Editor {...props} />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('My household receipts')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.name }).value).toBe('My household receipts')
  expect(store.getSnapshot().draft?.title).toBe('My household receipts')
  unchangedBusiness(props)
})
