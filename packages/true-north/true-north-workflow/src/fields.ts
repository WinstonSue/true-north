/** Safe field paths and conservative schema compatibility for workflow graphs. */
import type { JsonSchemaObject, WorkflowBinding, WorkflowDefinitionGraph, WorkflowPrimitiveCatalog } from './types.ts'
import { deepEqualJson, type JsonValue } from '@deepseek-ai/dsh-util-values'

const unsafe = new Set(['__proto__', 'prototype', 'constructor'])
/**
 * Reject empty and prototype-related path segments.
 * @param path - Dotted field path.
 * @returns whether the path can be inspected or assigned safely.
 */
export const safeWorkflowPath = (path: string): boolean =>
  path.split('.').every(part => part.length > 0 && !unsafe.has(part))
const objectSchema = (properties: Record<string, JsonSchemaObject>, required: string[] = []): JsonSchemaObject => ({
  type: 'object',
  properties,
  required,
  additionalProperties: true,
})
const workflowResourceSchema = objectSchema({ uri: { type: 'string' }, revision: { type: 'string' } }, [
  'uri',
  'revision',
])

/**
 * Inspect fixed graph input using the supported CSP-safe schema subset.
 * @param schema - Input schema metadata.
 * @param value - Candidate fixed value.
 * @returns shape and constraint diagnostics; execution additionally uses Ajv.
 */
export function validateWorkflowValue(schema: JsonSchemaObject, value: unknown): string[] {
  const invalidSchema = workflowSchemaErrors(schema)
  if (invalidSchema.length) return invalidSchema
  const errors: string[] = []
  const visit = (spec: JsonSchemaObject, current: unknown, path: string) => {
    const types = Array.isArray(spec.type) ? spec.type : spec.type ? [spec.type] : []
    const actual = current === null ? 'null' : Array.isArray(current) ? 'array' : typeof current
    if (
      types.length &&
      !types.includes(actual) &&
      !(actual === 'number' && types.includes('integer') && Number.isInteger(current))
    ) {
      errors.push(`${path}: type`)
      return
    }
    if (Array.isArray(spec.enum) && !spec.enum.some(item => JSON.stringify(item) === JSON.stringify(current)))
      errors.push(`${path}: enum`)
    if (typeof current === 'number') {
      for (const [key, valid] of [
        ['minimum', (limit: number) => current >= limit],
        ['maximum', (limit: number) => current <= limit],
        ['exclusiveMinimum', (limit: number) => current > limit],
        ['exclusiveMaximum', (limit: number) => current < limit],
      ] as const)
        if (typeof spec[key] === 'number' && !valid(spec[key])) errors.push(`${path}: ${key}`)
    }
    if (typeof current === 'string') {
      if (typeof spec.minLength === 'number' && current.length < spec.minLength) errors.push(`${path}: minLength`)
      if (typeof spec.maxLength === 'number' && current.length > spec.maxLength) errors.push(`${path}: maxLength`)
      if (typeof spec.pattern === 'string' && !new RegExp(spec.pattern).test(current)) errors.push(`${path}: pattern`)
    }
    if (Array.isArray(current)) {
      if (typeof spec.minItems === 'number' && current.length < spec.minItems) errors.push(`${path}: minItems`)
      if (typeof spec.maxItems === 'number' && current.length > spec.maxItems) errors.push(`${path}: maxItems`)
      if (spec.items && typeof spec.items === 'object' && !Array.isArray(spec.items))
        current.forEach((item, index) => {
          visit(spec.items as JsonSchemaObject, item, `${path}.${index}`)
        })
    } else if (current && typeof current === 'object') {
      const properties = (spec.properties || {}) as Record<string, JsonSchemaObject>
      for (const key of (spec.required || []) as string[])
        if (!Object.prototype.hasOwnProperty.call(current, key)) errors.push(`${path}.${key}: required`)
      for (const [key, entry] of Object.entries(current)) {
        if (properties[key]) visit(properties[key], entry, `${path}.${key}`)
        else if (spec.additionalProperties === false) errors.push(`${path}.${key}: additional property`)
      }
    }
    for (const keyword of ['anyOf', 'oneOf', 'allOf'] as const) {
      if (!Array.isArray(spec[keyword])) continue
      const matches = spec[keyword].filter(
        branch => !validateWorkflowValue(branch as JsonSchemaObject, current).length,
      ).length
      if (
        (keyword === 'anyOf' && !matches) ||
        (keyword === 'oneOf' && matches !== 1) ||
        (keyword === 'allOf' && matches !== spec[keyword].length)
      )
        errors.push(`${path}: ${keyword}`)
    }
  }
  visit(schema, value, 'input')
  return errors
}

/**
 * Inspect schema metadata without generated code.
 * @param schema - Capability schema shown by the editor.
 * @returns malformed type, required-field and regular-expression diagnostics.
 */
export function workflowSchemaErrors(schema: JsonSchemaObject): string[] {
  const allowed = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
  const errors: string[] = []
  const inspect = (spec: JsonValue) => {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      errors.push('Invalid schema')
      return
    }
    const types = Array.isArray(spec.type) ? spec.type : spec.type ? [spec.type] : []
    if (types.some(type => typeof type !== 'string' || !allowed.has(type))) errors.push('Invalid schema type')
    if (
      spec.required !== undefined &&
      (!Array.isArray(spec.required) || spec.required.some(key => typeof key !== 'string'))
    )
      errors.push('Invalid required fields')
    if (typeof spec.pattern === 'string')
      try {
        new RegExp(spec.pattern)
      } catch {
        errors.push('Invalid pattern')
      }
    if (spec.properties && typeof spec.properties === 'object')
      Object.values(spec.properties).forEach((child) => {
        inspect(child)
      })
    if (spec.items && typeof spec.items === 'object') inspect(spec.items)
    for (const key of ['anyOf', 'oneOf', 'allOf'])
      if (Array.isArray(spec[key]))
        spec[key].forEach((child) => {
          inspect(child)
        })
  }
  inspect(schema)
  return errors
}

/** One field's schema and whether every segment is required by its parent. */
export type WorkflowField = { path: string; schema: JsonSchemaObject; required: boolean }

/**
 * Inspect one safe path inside an object schema.
 * @param schema - Capability metadata; absence means no declared field.
 * @param path - Dotted property path, or empty for the complete object.
 * @returns field metadata, or null for absent or unsafe paths.
 */
export function resolveWorkflowField(schema: JsonSchemaObject | undefined, path: string): WorkflowField | null {
  if (!schema || (path && !safeWorkflowPath(path))) return null
  let current = schema
  let required = true
  for (const part of path ? path.split('.') : []) {
    const properties = current.properties as Record<string, JsonSchemaObject> | undefined
    if (!properties?.[part]) return null
    required = required && Array.isArray(current.required) && current.required.includes(part)
    current = properties[part]
  }
  return { path, schema: current, required }
}

/**
 * Enumerate declared object fields with inherited requiredness.
 * @param schema - Object schema; absence yields no fields.
 * @param prefix - Parent path; omission starts at the root.
 * @param required - Parent requiredness; omission treats the root as required.
 * @returns fields in declaration order, including nested object properties.
 */
export function workflowFields(schema?: JsonSchemaObject, prefix = '', required = true): WorkflowField[] {
  if (!schema) return []
  return Object.entries((schema.properties || {}) as Record<string, JsonSchemaObject>).flatMap(([key, field]) => {
    const path = prefix ? `${prefix}.${key}` : key
    const fieldRequired = required && Array.isArray(schema.required) && schema.required.includes(key)
    return [{ path, schema: field, required: fieldRequired }, ...workflowFields(field, path, fieldRequired)]
  })
}

/**
 * Check a conservative schema assignment without assuming composite compatibility.
 * @param source - Declared source schema; absence is incompatible.
 * @param target - Required destination schema; absence is incompatible.
 * @returns whether the source type and constraints satisfy the target.
 */
export function canAssignWorkflowField(source?: JsonSchemaObject, target?: JsonSchemaObject): boolean {
  if (source && target && deepEqualJson(source, target)) return true
  if (!source || !target || typeof source.type !== 'string' || typeof target.type !== 'string') return false
  if (source.type !== target.type && !(source.type === 'integer' && target.type === 'number')) return false
  const targetEnum = target.enum
  if (
    targetEnum &&
    (!Array.isArray(targetEnum) ||
      !Array.isArray(source.enum) ||
      !source.enum.every(value => targetEnum.includes(value)))
  )
    return false
  if (['anyOf', 'oneOf', 'allOf', '$ref'].some(key => source[key] || target[key])) return false
  if (target.type === 'array')
    return canAssignWorkflowField(source.items as JsonSchemaObject, target.items as JsonSchemaObject)
  if (target.type === 'object') {
    const sourceProperties = (source.properties || {}) as Record<string, JsonSchemaObject>
    const targetProperties = (target.properties || {}) as Record<string, JsonSchemaObject>
    for (const key of (target.required || []) as string[]) {
      if (
        !(source.required as string[] | undefined)?.includes(key) ||
        !canAssignWorkflowField(sourceProperties[key], targetProperties[key])
      )
        return false
    }
    return Object.keys(sourceProperties).every(
      key => !targetProperties[key] || canAssignWorkflowField(sourceProperties[key], targetProperties[key]),
    )
  }
  return true
}

/**
 * Expand node-relative field paths into their canonical form.
 * @param path - Authored event or node path.
 * @param direction - Destination paths default to the node input section.
 * @returns an event path or a path prefixed by nodes.
 */
export function normalizeWorkflowPath(path: string, direction: 'from' | 'to'): string {
  if (path.startsWith('event.') || path.startsWith('nodes.')) return path
  const [key, ...rest] = path.split('.')
  if (direction === 'to' && rest[0] !== 'input') rest.unshift('input')
  return `nodes.${key}.${rest.join('.')}`
}

/**
 * Normalize both sides of each authored assignment.
 * @param bindings - Authored field assignments.
 * @returns detached assignments with canonical paths.
 */
export function normalizeWorkflowBindings(bindings: WorkflowBinding[]): WorkflowBinding[] {
  return bindings.map(({ from, to }) => ({
    from: normalizeWorkflowPath(from, 'from'),
    to: normalizeWorkflowPath(to, 'to'),
  }))
}

/**
 * Find all transitive predecessors while containing draft cycles.
 * @param graph - Current graph.
 * @param key - Target node.
 * @returns unique ancestor keys, excluding the target itself.
 */
export function workflowAncestors(graph: WorkflowDefinitionGraph, key: string): Set<string> {
  const found = new Set<string>()
  const visit = (node: string) => {
    for (const edge of graph.edges.filter(item => item.to === node)) {
      if (found.has(edge.from)) continue
      found.add(edge.from)
      visit(edge.from)
    }
  }
  visit(key)
  found.delete(key)
  return found
}

/**
 * Read a node's declared input metadata.
 * @param graph - Current graph.
 * @param key - Authored node key.
 * @param catalog - Current or frozen capabilities.
 * @returns its command or confirmation schema, or undefined when unavailable.
 */
export function workflowInputSchema(
  graph: WorkflowDefinitionGraph,
  key: string,
  catalog: WorkflowPrimitiveCatalog,
): JsonSchemaObject | undefined {
  const node = graph.nodes.find(item => item.key === key)
  return node?.kind === 'workspace'
    ? catalog.workspaces.get(node.contributionId)?.inputSchema
    : node?.kind === 'command'
      ? catalog.commands.get(node.contributionId)?.inputSchema
      : node?.kind === 'external'
        ? catalog.externals?.get(node.contributionId)?.inputSchema
        : undefined
}

/**
 * Resolve an event, predecessor output or resource field.
 * @param graph - Current graph.
 * @param path - Canonical or node-relative source path.
 * @param catalog - Current or frozen capabilities.
 * @returns declared field metadata, or null when absent or unsafe.
 */
export function workflowSourceField(
  graph: WorkflowDefinitionGraph,
  path: string,
  catalog: WorkflowPrimitiveCatalog,
): WorkflowField | null {
  const normalized = normalizeWorkflowPath(path, 'from')
  if (!safeWorkflowPath(normalized)) return null
  if (normalized === 'event.payload' || normalized.startsWith('event.payload.'))
    return resolveWorkflowField(
      catalog.events.get(graph.start.eventContributionId)?.payloadSchema,
      normalized.slice('event.payload'.length).replace(/^\./, ''),
    )
  const [, key, section, ...parts] = normalized.split('.')
  const node = graph.nodes.find(item => item.key === key)
  if (!node) return null
  const schema =
    section === 'resource' && node.kind !== 'external'
      ? workflowResourceSchema
      : section !== 'output'
        ? undefined
        : node.kind === 'workspace'
          ? catalog.commands.get(catalog.workspaces.get(node.contributionId)?.producesCommand || '')?.inputSchema
          : node.kind === 'command'
            ? catalog.commands.get(node.contributionId)?.outputSchema
            : node.kind === 'external'
              ? catalog.externals?.get(node.contributionId)?.outputSchema
              : undefined
  return resolveWorkflowField(schema, parts.join('.'))
}

/**
 * Find schema-compatible values from the target node's strict predecessors.
 * @param graph - Current graph draft.
 * @param key - Target authored node key.
 * @param path - Destination input property, or empty for the full input object.
 * @param catalog - Current or pinned metadata.
 * @returns canonical source paths that satisfy target type and requiredness.
 */
export function workflowInputSources(
  graph: WorkflowDefinitionGraph,
  key: string,
  path: string,
  catalog: WorkflowPrimitiveCatalog,
): string[] {
  const target = resolveWorkflowField(workflowInputSchema(graph, key, catalog), path)
  if (!target) return []
  const result: string[] = []
  for (const ancestor of workflowAncestors(graph, key)) {
    const node = graph.nodes.find(value => value.key === ancestor)
    const spec = node?.kind === 'workspace' ? catalog.workspaces.get(node.contributionId) : undefined
    const schema =
      ancestor === 'start'
        ? catalog.events.get(graph.start.eventContributionId)?.payloadSchema
        : spec
          ? catalog.commands.get(spec.producesCommand)?.inputSchema
          : node
            ? node.kind === 'external'
              ? catalog.externals?.get(node.contributionId)?.outputSchema
              : catalog.commands.get(node.contributionId)?.outputSchema
            : undefined
    const prefix = ancestor === 'start' ? 'event.payload' : `nodes.${ancestor}.output`
    for (const field of [...(schema ? [{ path: '', schema, required: true }] : []), ...workflowFields(schema)]) {
      if (canAssignWorkflowField(field.schema, target.schema) && (!target.required || field.required))
        result.push(prefix + (field.path ? `.${field.path}` : ''))
    }
    if (ancestor !== 'start' && node?.kind !== 'external')
      for (const field of workflowFields(workflowResourceSchema)) {
        if (canAssignWorkflowField(field.schema, target.schema)) result.push(`nodes.${ancestor}.resource.${field.path}`)
      }
  }
  return result
}
