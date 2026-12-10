/** One-off draft admission keeps external confirmations and command execution separate. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi, type TestContext } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { WorkflowRuntime } from '../src/runtime.ts'
import type * as W from '../src/types.ts'

const id = brandString<W.WorkflowCompositionId>('composition-one')
const command = brandString<W.WorkflowContributionId>('test.read')
const source = brandString<W.WorkflowWorkspaceSourceId>('test.proposal')
const reference = (value: string): W.WorkflowSourceWorkspaceRef => ({
  source,
  id: brandString<W.WorkflowSourceWorkspaceId>(value),
})
const authored: W.WorkflowCompositionInput = {
  title: 'Two existing suggestions',
  nodes: [
    { key: 'a', workspace: reference('one') },
    { key: 'b', workspace: reference('two') },
  ],
  edges: [
    {
      key: 'a-b',
      from: 'a',
      to: 'b',
      commands: [
        { commandId: command, input: { fixed: 1 }, bindings: [{ from: 'nodes.a.input.value', to: 'input.value' }] },
        { commandId: command, input: {}, bindings: [{ from: 'previous.output.value', to: 'input.value' }] },
      ],
    },
  ],
}
async function fixture(test: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-compose-')),
    path = join(root, 'workflow.sqlite')
  const runtimes: WorkflowRuntime[] = []
  test.onTestFinished(async () => {
    for (const runtime of runtimes.reverse()) await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const open = async () => {
    const runtime = new WorkflowRuntime(
      { databasePath: path, eventBatchSize: 2, maxEventAttempts: 2, diagnosticTextChars: 100, diagnosticArrayItems: 5 },
      vi.fn(),
      vi.fn(),
    )
    runtimes.push(runtime)
    await runtime.open()
    return runtime
  }
  const execute = vi.fn<W.WorkflowCommandHandler['execute']>(async input => ({ status: 'applied', output: input }))
  const provider: W.WorkflowProvider = {
    namespace: 'test',
    commands: { read: { readOnly: true, inputSchema: {}, execute } },
    workspaceSources: {
      proposal: {
        resolve: async key =>
          key === 'missing'
            ? null
            : {
              title: String(key),
              kind: 'test.suggestion',
              revision: 1,
              phase: 'draft',
              input: { value: key },
              receipt: null,
            },
      },
    },
  }
  const runtime = await open()
  return { root, path, runtime, open, provider, execute }
}

it('persists only one-off intent and pins, and replays an exact creation after reader removal and restart', async (test) => {
  const f = await fixture(test),
    dispose = f.runtime.register(f.provider)
  test.onTestFinished(dispose)
  const result = await f.runtime.compositions.create(id, authored)
  expect(result).toMatchObject({ status: 'updated', value: { id, revision: 1, edges: authored.edges } })
  expect(f.execute).not.toHaveBeenCalled()
  const view = await f.runtime.snapshot()
  expect(view.definitions).toEqual([])
  expect(view.associations).toEqual([])
  expect(view.plans).toEqual([])
  expect(view.workspaces).toEqual([])
  await dispose()
  expect(await f.runtime.compositions.create(id, authored)).toEqual(result)
  await f.runtime.close()
  const reopened = await f.open()
  expect(await reopened.compositions.create(id, authored)).toEqual(result)
  expect(await reopened.compositions.create(id, { ...authored, title: 'Changed request' })).toEqual({
    status: 'conflict',
    actualRevision: 1,
  })
})

it('validates unique suggestion identities, dependency cycles, sources and previous-result references before writing', async (test) => {
  const f = await fixture(test),
    dispose = f.runtime.register(f.provider)
  test.onTestFinished(dispose)
  const variants: W.WorkflowCompositionInput[] = [
    { ...authored, nodes: [authored.nodes[0]!, { ...authored.nodes[1]!, workspace: reference('one') }] },
    { ...authored, nodes: [authored.nodes[0]!, { ...authored.nodes[1]!, workspace: reference('missing') }] },
    { ...authored, edges: [...authored.edges, { ...authored.edges[0]!, key: 'back', from: 'b', to: 'a' }] },
    { ...authored, edges: [{ ...authored.edges[0]!, from: 'start' }] },
    {
      ...authored,
      edges: [
        {
          ...authored.edges[0]!,
          commands: [{ commandId: command, input: {}, bindings: [{ from: 'previous.output', to: 'input' }] }],
        },
      ],
    },
  ]
  for (const value of variants)
    expect(await f.runtime.compositions.create(id, value)).toMatchObject({ status: 'rejected' })
  expect(await f.runtime.db.transaction(tx => tx.all('composition'))).toEqual([])
  expect(f.execute).not.toHaveBeenCalled()
})

it('rejects an uncompensatable queued write and uses explicit revision checks for concurrent edits', async (test) => {
  const f = await fixture(test)
  f.provider.commands!.unsafe = { inputSchema: {}, execute: f.execute }
  const dispose = f.runtime.register(f.provider)
  test.onTestFinished(dispose)
  const unsafe = {
    ...authored,
    edges: [
      {
        ...authored.edges[0]!,
        commands: [{ commandId: brandString<W.WorkflowContributionId>('test.unsafe'), input: {}, bindings: [] }],
      },
    ],
  }
  expect(await f.runtime.compositions.create(id, unsafe)).toMatchObject({
    status: 'rejected',
    issues: [{ code: 'missing-compensate' }],
  })
  await f.runtime.compositions.create(id, authored)
  const updated = await Promise.all([
    f.runtime.compositions.save(id, 1, { ...authored, title: 'First edit' }),
    f.runtime.compositions.save(id, 1, { ...authored, title: 'Second edit' }),
  ])
  expect(updated.map(value => value.status).sort()).toEqual(['conflict', 'updated'])
  expect(await f.runtime.compositions.create(id, authored)).toEqual({ status: 'conflict', actualRevision: 2 })
  expect(f.execute).not.toHaveBeenCalled()
})

it('adds the composition table to generation one without rewriting records and refuses future generations', async (test) => {
  const f = await fixture(test)
  const definition = await f.runtime.definitions.create({ title: 'Existing native draft' })
  expect(definition.status).toBe('updated')
  await f.runtime.close()
  const old = new DatabaseSync(f.path)
  const before = old.prepare('SELECT value FROM workflow_definition').all()
  old.exec(
    'DROP TABLE workflow_association_review; DROP TABLE workflow_association_receipt; DROP TABLE workflow_composition; DROP INDEX workflow_composition_run_unique; DROP INDEX IF EXISTS workflow_schedule_unique; PRAGMA user_version = 1',
  )
  old.close()
  const migrated = await f.open()
  expect(await migrated.db.transaction(tx => tx.all('composition'))).toEqual([])
  await migrated.close()
  const database = new DatabaseSync(f.path)
  expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
  expect(database.prepare('SELECT value FROM workflow_definition').all()).toEqual(before)
  database.exec('PRAGMA user_version = 8')
  database.close()
  await expect(f.open()).rejects.toMatchObject({ code: 'business-workflow/schema-version' })
})

it('pins an optional first-command confirmation and rejects a mismatched gate without writing a draft', async (test) => {
  const f = await fixture(test)
  const confirmation = brandString<W.WorkflowContributionId>('test.confirm')
  f.provider.workspaces = { confirm: { inputSchema: {}, producesCommand: command } }
  const dispose = f.runtime.register(f.provider)
  test.onTestFinished(dispose)
  const input = { ...authored, edges: [{ ...authored.edges[0]!, interactionId: confirmation }] }
  const mismatch = {
    ...input,
    edges: [
      {
        ...input.edges[0]!,
        commands: [{ commandId: brandString<W.WorkflowContributionId>('test.other'), input: {}, bindings: [] }],
      },
    ],
  }
  const rejected = await f.runtime.compositions.create(id, mismatch)
  expect(rejected.status).toBe('rejected')
  if (rejected.status !== 'rejected') throw new Error('Expected mismatched confirmation rejection')
  expect(rejected.issues.map(issue => issue.code)).toContain('invalid-workspace-pair')
  expect(await f.runtime.compositions.create(id, input)).toMatchObject({
    status: 'updated',
    value: { pins: { workspaces: { [confirmation]: { producesCommand: command } } } },
  })
  expect(f.execute).not.toHaveBeenCalled()
})
