/** Safe event and predecessor-output binding into reviewed workflow input. */
import { normalizeWorkflowBindings, safeWorkflowPath } from './fields.ts'
import type { WorkflowBinding } from './types.ts'

/** Resource produced by an already committed predecessor. */
export type NodeResource = { uri: string; revision: string }

/** Committed event and predecessor values available to an input binding. */
export type BindingContext = {
  event: { payload?: Record<string, unknown> }
  nodes: Record<string, { input?: unknown; output?: unknown; resource?: NodeResource }>
}

/**
 * Reject absent assignments and non-object values assigned to the complete input.
 * @param nodeKey - Target execution node.
 * @param bindings - Frozen assignments.
 * @param ctx - Committed predecessor values.
 * @returns input problems; fixed fields cannot silently replace an incompatible explicit source.
 */
export function workflowBindingErrors(nodeKey: string, bindings: WorkflowBinding[], ctx: BindingContext): string[] {
  const prefixes = [`${nodeKey}.input`, `nodes.${nodeKey}.input`, nodeKey]
  return normalizeWorkflowBindings(bindings).flatMap((binding) => {
    const to = binding.to.startsWith('nodes.') ? binding.to.slice('nodes.'.length) : binding.to
    if (!prefixes.some(prefix => to === prefix || to.startsWith(`${prefix}.`))) return []
    const value = readPath(contextRoot(ctx), binding.from)
    if (value === undefined) return [`Missing approved source value: ${binding.from}`]
    if (
      (to === `${nodeKey}.input` || to === nodeKey) &&
      (value === null || typeof value !== 'object' || Array.isArray(value))
    )
      return [`Whole-input source must be an object: ${binding.from}`]
    return []
  })
}

function readPath(root: unknown, path: string): unknown {
  if (!safeWorkflowPath(path)) return undefined
  const parts = path.split('.').filter(Boolean)
  let current: unknown = root
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined
    if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

function writePath(root: Record<string, unknown>, path: string, value: unknown) {
  if (!safeWorkflowPath(path)) return
  const parts = path.split('.').filter(Boolean)
  const last = parts.pop()
  if (last === undefined) return
  let current: Record<string, unknown> = root
  for (const key of parts) {
    const next = current[key]
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      current[key] = {}
    }
    current = current[key] as Record<string, unknown>
  }
  current[last] = value
}

function contextRoot(ctx: BindingContext): Record<string, unknown> {
  return { event: ctx.event, nodes: ctx.nodes }
}

/**
 * Bind committed predecessor values over a detached fixed input.
 * @param nodeKey - Target graph node.
 * @param bindings - Authored field assignments.
 * @param ctx - Committed event and node outputs.
 * @param fixed - Explicit fixed fields; omission starts an empty object.
 * @returns the combined input; missing source fields remain absent and unsafe paths are ignored.
 */
export function boundInputFor(
  nodeKey: string,
  bindings: WorkflowBinding[],
  ctx: BindingContext,
  fixed: Record<string, unknown> = {},
): Record<string, unknown> {
  const input: Record<string, unknown> = structuredClone(fixed)
  const prefixes = [`${nodeKey}.input`, `nodes.${nodeKey}.input`, nodeKey]
  for (const binding of normalizeWorkflowBindings(bindings)) {
    const to = binding.to.startsWith('nodes.') ? binding.to.slice('nodes.'.length) : binding.to
    const matches = prefixes.some(prefix => to === prefix || to.startsWith(`${prefix}.`))
    if (!matches) continue
    const value = readPath(contextRoot(ctx), binding.from)
    if (value === undefined) continue
    if (to === `${nodeKey}.input` || to === nodeKey) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        Object.assign(input, value as Record<string, unknown>)
      }
      continue
    }
    const rest = to.startsWith(`${nodeKey}.input.`)
      ? to.slice(`${nodeKey}.input.`.length)
      : to.startsWith(`${nodeKey}.`)
        ? to.slice(`${nodeKey}.`.length).replace(/^input\./, '')
        : to
    if (rest) writePath(input, rest, value)
  }
  return input
}
