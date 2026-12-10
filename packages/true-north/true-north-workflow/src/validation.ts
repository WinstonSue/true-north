/** Published-graph capability, dependency and field compatibility validation. */
import type {
  JsonSchemaObject,
  WorkflowDefinitionGraph,
  WorkflowDefinitionIssue,
  WorkflowPrimitiveCatalog,
} from './types.ts'
import {
  canAssignWorkflowField,
  normalizeWorkflowBindings,
  resolveWorkflowField,
  safeWorkflowPath,
  validateWorkflowValue,
  workflowAncestors,
  workflowFields,
  workflowInputSchema,
  workflowSchemaErrors,
  workflowSourceField,
} from './fields.ts'

/**
 * Inspect executable capabilities and input assignments beyond DAG structure.
 * @param graph - Structurally validated candidate graph.
 * @param catalog - Current or frozen capability metadata.
 * @returns publication issues, including unsupported semantics and missing compensation.
 */
export function inspectPublishedWorkflow(
  graph: WorkflowDefinitionGraph,
  catalog: WorkflowPrimitiveCatalog,
): WorkflowDefinitionIssue[] {
  const issues: WorkflowDefinitionIssue[] = []
  const add = (
    code: WorkflowDefinitionIssue['code'],
    message: string,
    context: Partial<WorkflowDefinitionIssue> = {},
  ) => issues.push({ code, message, ...context })
  if (!graph.nodes.length) add('empty-graph', 'Workflow requires at least one executable step')
  if (!catalog.events.has(graph.start.eventContributionId))
    add('unknown-start-event', 'Choose a registered start event', { nodeKey: 'start' })
  if (graph.start.filter && Object.keys(graph.start.filter).length)
    add('unsupported-semantics', 'Start filters are not supported', { nodeKey: 'start' })
  for (const edge of graph.edges) {
    if (edge.condition !== undefined)
      add('unsupported-semantics', 'Conditional connections are not supported', { edgeKey: edge.key })
  }
  const eventSchema = catalog.events.get(graph.start.eventContributionId)?.payloadSchema
  if (eventSchema && workflowSchemaErrors(eventSchema).length)
    add('invalid-schema', 'Invalid event payload schema', { nodeKey: 'start' })
  for (const node of graph.nodes) {
    const context = { nodeKey: node.key }
    if (!workflowAncestors(graph, node.key).has('start'))
      add('unreachable-node', 'Step is not reachable from start', context)
    if (!['workspace', 'command', 'external'].includes(node.kind)) {
      add('unsupported-semantics', 'Choose a command, confirmation workspace or external task', context)
      continue
    }
    const spec =
      node.kind === 'command' ? catalog.commands.get(node.contributionId)
        : node.kind === 'external' ? catalog.externals?.get(node.contributionId)
          : catalog.workspaces.get(node.contributionId)
    if (!spec) {
      add('unknown-contribution', `Unknown ${node.kind}: ${node.contributionId}`, context)
      continue
    }
    if (node.kind === 'command') {
      const command = catalog.commands.get(node.contributionId)
      if (!command) continue
      if (
        !command.readOnly &&
        (!command.compensate || command.compensate === node.contributionId || !catalog.commands.has(command.compensate))
      )
        add('missing-compensate', 'Write action has no registered compensation', context)
      if (command.outputSchema && workflowSchemaErrors(command.outputSchema).length)
        add('invalid-schema', 'Invalid output schema', context)
    } else if (node.kind === 'external') {
      const external = catalog.externals?.get(node.contributionId)
      if (external?.outputSchema && workflowSchemaErrors(external.outputSchema).length)
        add('invalid-schema', 'Invalid external output schema', context)
    } else {
      const workspace = catalog.workspaces.get(node.contributionId)
      if (!workspace) continue
      const outgoing = graph.edges.filter(edge => edge.from === node.key)
      const command = graph.nodes.find(item => item.key === outgoing[0]?.to)
      if (
        outgoing.length !== 1 ||
        command?.kind !== 'command' ||
        command.contributionId !== workspace.producesCommand ||
        graph.edges.filter(edge => edge.to === command.key).length !== 1
      )
        add(
          'invalid-workspace-pair',
          'Confirmation must have exactly one paired action, with no other action predecessors',
          context,
        )
    }
    const schema = spec.inputSchema
    if (workflowSchemaErrors(schema).length) {
      add('invalid-schema', 'Invalid input schema', context)
      continue
    }
    // Required values can arrive through bindings; validate fixed values without requiring those fields yet.
    const partial = (value: Record<string, unknown>): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => key !== 'required')
          .map(([key, entry]) => [
            key,
            key === 'properties' && entry && typeof entry === 'object'
              ? Object.fromEntries(
                Object.entries(entry).map(([field, child]) => [field, partial(child as Record<string, unknown>)]),
              )
              : key === 'anyOf' && Array.isArray(entry)
                ? entry.map(branch => partial(branch as Record<string, unknown>))
                : entry,
          ]),
      )
    if (node.config && validateWorkflowValue(partial(schema) as JsonSchemaObject, node.config).length)
      add('invalid-input', 'Fixed input does not satisfy the input schema', context)
    const bindings = normalizeWorkflowBindings(graph.bindings).filter(
      binding => binding.to === `nodes.${node.key}.input` || binding.to.startsWith(`nodes.${node.key}.input.`),
    )
    for (const field of workflowFields(schema).filter(item => item.required)) {
      const fixed = field.path
        .split('.')
        .reduce<unknown>(
          (value, part) =>
            value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, part)
              ? (value as Record<string, unknown>)[part]
              : undefined,
          node.config,
        )
      const supplied = bindings.some((binding) => {
        const target = binding.to.slice(`nodes.${node.key}.input`.length).replace(/^\./, '')
        if (target !== field.path && target && !field.path.startsWith(`${target}.`)) return false
        const source = workflowSourceField(
          graph,
          binding.from + (target === field.path ? '' : `.${field.path.slice(target ? target.length + 1 : 0)}`),
          catalog,
        )
        return source?.required === true
      })
      if (fixed === undefined && !supplied)
        add('missing-input', 'Required input is not configured', { ...context, field: field.path })
    }
    const alternatives = schema.anyOf as Array<{ required?: string[] }> | undefined
    if (
      alternatives?.length &&
      !bindings.some(binding => binding.to === `nodes.${node.key}.input` &&
        canAssignWorkflowField(workflowSourceField(graph, binding.from, catalog)?.schema, schema)) &&
      !alternatives.some(alternative =>
        (alternative.required ?? []).every(
          field =>
            node.config?.[field] !== undefined ||
            bindings.some(
              binding =>
                binding.to === `nodes.${node.key}.input.${field}` &&
                workflowSourceField(graph, binding.from, catalog)?.required,
            ),
        ),
      )
    )
      add('missing-input', 'Configure at least one supported input alternative', {
        ...context,
        field: alternatives.flatMap(item => item.required || []).join(' / '),
      })
  }
  const targets: Array<{ nodeKey: string; path: string }> = []
  normalizeWorkflowBindings(graph.bindings).forEach((binding, bindingIndex) => {
    const targetParts = binding.to.split('.')
    const nodeKey = targetParts[1] ?? ''
    const path = targetParts.slice(3).join('.')
    const context = { nodeKey, field: path, bindingIndex }
    if (
      !safeWorkflowPath(binding.from) ||
      !safeWorkflowPath(binding.to) ||
      targetParts[0] !== 'nodes' ||
      targetParts[2] !== 'input'
    ) {
      add('invalid-binding', 'Invalid field path', context)
      return
    }
    const target = resolveWorkflowField(workflowInputSchema(graph, nodeKey, catalog), path)
    const source = workflowSourceField(graph, binding.from, catalog)
    if (!target || !source) add('unknown-field', 'Source or target field is not declared', context)
    else if (!canAssignWorkflowField(source.schema, target.schema))
      add('incompatible-field', 'Source and target types are incompatible', context)
    const ancestors = workflowAncestors(graph, nodeKey)
    const sourceKey = binding.from.startsWith('event.payload') ? 'start' : (binding.from.split('.')[1] ?? '')
    if (!ancestors.has(sourceKey)) add('not-upstream', 'Field source must be a strict predecessor', context)
    const overlaps = (a: string, b: string) => !a || !b || a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
    const node = graph.nodes.find(item => item.key === nodeKey)
    const fixedPaths = (value: Record<string, unknown>, prefix = ''): string[] =>
      Object.entries(value).flatMap(([key, entry]) => {
        const current = prefix ? `${prefix}.${key}` : key
        return entry && typeof entry === 'object' && !Array.isArray(entry)
          ? fixedPaths(entry as Record<string, unknown>, current)
          : [current]
      })
    if (
      targets.some(target => target.nodeKey === nodeKey && overlaps(target.path, path)) ||
      fixedPaths(node?.config || {}).some(fixed => overlaps(fixed, path))
    )
      add('conflicting-input', 'Input is assigned more than once', context)
    targets.push({ nodeKey, path })
  })
  return issues
}

/**
 * Check a proposed connection while allowing incomplete draft configuration.
 * @param graph - Current editor graph.
 * @param from - Authored source node or start.
 * @param to - Authored destination node.
 * @param catalog - Current capability metadata.
 * @returns a stable issue code, or null when the connection is allowed.
 */
export function workflowConnectionIssue(
  graph: WorkflowDefinitionGraph,
  from: string,
  to: string,
  catalog: WorkflowPrimitiveCatalog,
): WorkflowDefinitionIssue['code'] | null {
  if (from === to || to === 'start') return 'invalid-binding'
  if (graph.edges.some(edge => edge.from === from && edge.to === to)) return 'duplicate-connection'
  if (workflowAncestors(graph, from).has(to)) return 'cycle'
  const source = graph.nodes.find(node => node.key === from)
  const target = graph.nodes.find(node => node.key === to)
  if ((from !== 'start' && !source) || !target) return 'unknown-endpoint'
  if (source?.kind === 'workspace') {
    if (
      catalog.workspaces.get(source.contributionId)?.producesCommand !== target.contributionId ||
      target.kind !== 'command' ||
      graph.edges.some(edge => edge.from === from || edge.to === to)
    )
      return 'invalid-workspace-pair'
  }
  if (
    graph.edges.some(
      edge => edge.to === to && graph.nodes.some(node => node.key === edge.from && node.kind === 'workspace'),
    )
  )
    return 'invalid-workspace-pair'
  return null
}
