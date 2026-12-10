/** External tasks retain their authored input and can precede dependent actions. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { readCatalogDrag, addCatalogNode } from '../src/client/catalog-drag.ts'
import { emptyGraph, insertStep } from '../src/client/editor-model.ts'

it('admits only a currently available external task and inserts it before a dependent step', () => {
  const external = brandString<W.WorkflowContributionId>('automation.project')
  const command = brandString<W.WorkflowContributionId>('read')
  const catalog: W.WorkflowCatalogSnapshot = { resources: {}, events: {}, templates: {}, workspaces: {}, externals: { [external]: { nameKey: 'external.name', inputSchema: { type: 'object' }, outputSchema: { type: 'object' } } }, commands: { [command]: { nameKey: 'read.name', inputSchema: { type: 'object' }, readOnly: true } } }
  expect(readCatalogDrag(JSON.stringify({ kind: 'external', contributionId: 'missing' }), catalog)).toBeNull()
  const input = readCatalogDrag(JSON.stringify({ kind: 'external', contributionId: external }), catalog)
  expect(input).toEqual({ kind: 'external', contributionId: external })
  if (!input) throw new Error('Expected the registered external task')
  const graph = addCatalogNode(emptyGraph(), { kind: 'command', contributionId: command }, catalog)
  const edge = graph.edges[0]
  if (!edge) throw new Error('Expected the initial dependency')
  const inserted = insertStep(graph, 'start', edge.key, { kind: 'external', contributionId: external }, catalog)
  expect(inserted?.graph.nodes.find(node => node.key === inserted.selected)?.kind).toBe('external')
  expect(inserted?.graph.edges.map(row => [row.from, row.to])).toEqual([['start', inserted?.selected], [inserted?.selected, graph.nodes[0]?.key]])
})
