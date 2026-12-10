/** Paired confirmations return complete validated command input, including alternative fields. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { inspectPublishedWorkflow } from '../src/validation.ts'
import { canAssignWorkflowField } from '../src/fields.ts'
import type * as W from '../src/types.ts'

it('publishes a time-triggered confirmation with optional prefill and a complete paired result', () => {
  const id = (value: string) => brandString<W.WorkflowContributionId>(value)
  const input: W.JsonSchemaObject = { type: 'object', properties: { title: { type: 'string' }, name: { type: 'string' } },
    anyOf: [{ required: ['title'] }, { required: ['name'] }], additionalProperties: false }
  const catalog: W.WorkflowPrimitiveCatalog = { interactions: new Set(),
    events: new Map([[id('schedule.due'), { payloadSchema: { type: 'object', properties: {} } }]]),
    commands: new Map([[id('test.create'), { inputSchema: input, compensate: id('test.undo') }],
      [id('test.undo'), { inputSchema: { type: 'object' } }]]),
    workspaces: new Map([[id('test.review'), { inputSchema: { ...input, anyOf: [{}] }, producesCommand: id('test.create') }]]),
  }
  const graph: W.WorkflowDefinitionGraph = { schemaVersion: 1, start: { eventContributionId: id('schedule.due') },
    rollbackPolicy: 'confirmThenCompensate', nodes: [
      { key: 'review', kind: 'workspace', contributionId: id('test.review') },
      { key: 'create', kind: 'command', contributionId: id('test.create') },
    ], edges: [{ key: 'start-review', from: 'start', to: 'review' }, { key: 'review-create', from: 'review', to: 'create' }],
    bindings: [{ from: 'nodes.review.output', to: 'nodes.create.input' }],
  }
  expect(inspectPublishedWorkflow(graph, catalog)).toEqual([])
  expect(inspectPublishedWorkflow({ ...graph, bindings: [] }, catalog)).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'missing-input', nodeKey: 'create' }),
  ]))
  expect(canAssignWorkflowField(input, { ...input, anyOf: [{ required: ['name'] }] })).toBe(false)
})
