/** Shared one-off intent validation for draft admission and persisted execution authority. */
import { validateDefinitionGraph } from './graph.ts'
import { safeWorkflowPath } from './fields.ts'
import type * as W from './types.ts'

/**
 * Inspect paths, selected suggestions, queue order and reversible pinned capabilities.
 * @param input - Authored or persisted one-off intent.
 * @param catalog - Current or frozen metadata; executable handlers are excluded.
 * @returns selected pins and every issue preventing safe execution; no source read or write occurs.
 */
export function inspectCompositionInput(
  input: W.WorkflowCompositionInput,
  catalog: W.WorkflowPins,
): { pins: W.WorkflowPins; issues: W.WorkflowDefinitionIssue[] } {
  const issues = validateDefinitionGraph({ nodes: input.nodes, edges: input.edges, bindings: [] })
  const pins: W.WorkflowPins = { events: {}, commands: {}, workspaces: {} }
  const keys = new Set(input.nodes.map(node => node.key))
  for (const edge of input.edges)
    if (!keys.has(edge.from) || !keys.has(edge.to))
      issues.push({
        code: 'unknown-endpoint',
        message: 'A one-off queue requires two selected suggestions',
        edgeKey: edge.key,
      })
  const references = new Set<string>()
  for (const node of input.nodes) {
    if (!safeWorkflowPath(node.key) || node.key.includes('.'))
      issues.push({
        code: 'invalid-binding',
        message: 'Suggestion keys require safe single path segments',
        nodeKey: node.key,
      })
    const identity = JSON.stringify(node.workspace)
    if (references.has(identity))
      issues.push({
        code: 'duplicate-node',
        message: 'A suggestion can appear only once in a composition',
        nodeKey: node.key,
      })
    references.add(identity)
  }
  for (const edge of input.edges) {
    if (!edge.interactionId) continue
    const confirmation = catalog.workspaces[edge.interactionId]
    if (!confirmation)
      issues.push({
        code: 'unknown-contribution',
        message: 'The queue confirmation is unavailable',
        edgeKey: edge.key,
      })
    else if (confirmation.producesCommand !== edge.commands[0]?.commandId)
      issues.push({
        code: 'invalid-workspace-pair',
        message: 'The queue confirmation must authorize its first command',
        edgeKey: edge.key,
      })
    else pins.workspaces[edge.interactionId] = confirmation
  }
  for (const edge of input.edges)
    for (const [cursor, queued] of edge.commands.entries()) {
      const command = catalog.commands[queued.commandId]
      if (!command) {
        issues.push({ code: 'unknown-contribution', message: 'The queued command is unavailable', edgeKey: edge.key })
        continue
      }
      pins.commands[queued.commandId] = command
      if (!command.readOnly) {
        const inverse = command.compensate && catalog.commands[command.compensate]
        if (!inverse || command.compensate === queued.commandId)
          issues.push({
            code: 'missing-compensate',
            message: 'A queued write requires a distinct registered inverse',
            edgeKey: edge.key,
          })
        else if (command.compensate) pins.commands[command.compensate] = inverse
      }
      for (const binding of queued.bindings) {
        const parts = binding.from.split('.')
        const sourceExists =
          parts[0] === 'nodes'
            ? input.nodes.some(node => node.key === parts[1]) &&
              ['input', 'output', 'resource'].includes(parts[2] ?? '')
            : cursor > 0 && parts[0] === 'previous' && ['output', 'resource'].includes(parts[1] ?? '')
        if (
          !sourceExists ||
          !safeWorkflowPath(binding.from) ||
          !safeWorkflowPath(binding.to) ||
          !(binding.to === 'input' || binding.to.startsWith('input.'))
        )
          issues.push({
            code: 'invalid-binding',
            message: 'Choose an existing suggestion value or previous queue result and an input destination',
            edgeKey: edge.key,
          })
      }
    }
  return { pins, issues }
}
