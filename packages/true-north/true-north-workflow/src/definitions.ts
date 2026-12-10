/** Versioned workflow drafts and resource associations over short SQLite transactions. */
import { randomUUID } from 'node:crypto'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { brandString } from '@deepseek-ai/dsh-brand'
import { applyWorkflowAssociation } from './associations.ts'
import { normalizeWorkflowBindings } from './fields.ts'
import { emptyWorkflowGraph, validateDefinitionGraph, validatePublishedGraph } from './graph.ts'
import { graphSchema } from './schemas.ts'
import { versionRowKey, type WorkflowDatabase } from './store.ts'
import type { WorkflowRegistry } from './registry.ts'
import type * as T from './types.ts'

function parsedGraph(input: T.WorkflowDefinitionGraph): T.WorkflowDefinitionGraph {
  const parsed = graphSchema.safeParse(input)
  if (!parsed.success)
    throw new RemoteError('business-workflow/invalid-input', 'Review the workflow graph fields', {
      issues: parsed.error.issues.map(issue => issue.message),
    })
  return { ...parsed.data, bindings: normalizeWorkflowBindings(parsed.data.bindings) } as T.WorkflowDefinitionGraph
}
const rejected = <Value>(issues: T.WorkflowDefinitionIssue[]): T.WorkflowMutationResult<Value> => ({
  status: 'rejected',
  issues,
})

/** Native draft, immutable-publication and association operations. */
export class WorkflowDefinitions {
  constructor(
    private readonly db: WorkflowDatabase,
    private readonly registry: WorkflowRegistry,
  ) {}

  /**
   * Save a structurally valid editable draft.
   * @param input - User-authored draft or template copy.
   * @returns a saved draft or structural issues; drafts need not yet be executable.
   */
  async create(input: {
    id?: T.WorkflowDefinitionId
    title: string
    description?: string
    graph?: T.WorkflowDefinitionGraph
  }): Promise<T.WorkflowMutationResult<T.WorkflowDefinition>> {
    const graph = parsedGraph(input.graph ?? emptyWorkflowGraph())
    const issues = validateDefinitionGraph(graph)
    if (!input.title.trim())
      issues.push({ code: 'invalid-input', field: 'title', message: 'Workflow title is required' })
    if (issues.length) return rejected(issues)
    const id = input.id ?? brandString<T.WorkflowDefinitionId>(randomUUID())
    return this.db.transaction(async (tx) => {
      const previous = await tx.get('definition', id)
      if (previous)
        return previous.revision === 1 &&
          previous.title === input.title.trim() &&
          previous.description === (input.description ?? '') &&
          deepEqualJson(previous.graph, graph)
          ? { status: 'updated', value: previous }
          : { status: 'conflict', actualRevision: previous.revision }
      const now = new Date().toISOString()
      const value: T.WorkflowDefinition = {
        id,
        revision: 1,
        title: input.title.trim(),
        description: input.description ?? '',
        graph,
        status: 'draft',
        currentVersion: null,
        sourceTemplateKey: null,
        createdAt: now,
        updatedAt: now,
      }
      await tx.put('definition', value.id, value)
      return { status: 'updated', value }
    })
  }

  /**
   * Apply an optimistic edit without changing published versions.
   * @param id - Draft identity.
   * @param expectedRevision - Exact draft version reviewed.
   * @param input - Edited fields.
   * @returns an optimistic update; published versions remain unchanged.
   */
  async save(
    id: T.WorkflowDefinitionId,
    expectedRevision: number,
    input: { title?: string; description?: string; graph?: T.WorkflowDefinitionGraph },
  ): Promise<T.WorkflowMutationResult<T.WorkflowDefinition>> {
    const graph = input.graph ? parsedGraph(input.graph) : undefined
    const issues = graph ? validateDefinitionGraph(graph) : []
    if (input.title !== undefined && !input.title.trim())
      issues.push({ code: 'invalid-input', field: 'title', message: 'Workflow title is required' })
    if (issues.length) return rejected(issues)
    return this.db.transaction(async (tx) => {
      const current = await tx.get('definition', id)
      if (!current) return { status: 'notFound' }
      if (current.revision !== expectedRevision) return { status: 'conflict', actualRevision: current.revision }
      const value: T.WorkflowDefinition = {
        ...current,
        revision: current.revision + 1,
        title: input.title?.trim() ?? current.title,
        description: input.description ?? current.description,
        graph: graph ?? current.graph,
        status: graph ? 'draft' : current.status,
        updatedAt: new Date().toISOString(),
      }
      await tx.put('definition', id, value)
      return { status: 'updated', value }
    })
  }

  /**
   * Seal a validated graph and its capability metadata.
   * @param id - Reviewed definition.
   * @param expectedRevision - Exact graph draft version.
   * @returns a frozen executable version, or issues before any version is published.
   */
  async publish(
    id: T.WorkflowDefinitionId,
    expectedRevision: number,
  ): Promise<T.WorkflowMutationResult<T.WorkflowDefinitionVersion>> {
    const catalog = this.registry.catalog()
    return this.db.transaction(async (tx) => {
      const definition = await tx.get('definition', id)
      if (!definition) return { status: 'notFound' }
      if (definition.revision !== expectedRevision) return { status: 'conflict', actualRevision: definition.revision }
      const issues = validatePublishedGraph(definition.graph, catalog)
      if (issues.length) return rejected(issues)
      const version: T.WorkflowDefinitionVersion = {
        definitionId: id,
        version: (definition.currentVersion ?? 0) + 1,
        graph: definition.graph,
        pins: this.registry.pin(definition.graph),
        publishedAt: new Date().toISOString(),
      }
      await tx.put('version', versionRowKey(id, version.version), version)
      await tx.put('definition', id, {
        ...definition,
        revision: definition.revision + 1,
        status: 'published',
        currentVersion: version.version,
        updatedAt: version.publishedAt,
      })
      return { status: 'updated', value: version }
    })
  }

  /**
   * Bind or disable a resource's future event-triggered workflow.
   * @param input - Resource owner, reviewed association version and selected immutable-version policy.
   * @returns the current association; existing plans retain their frozen graph.
   */
  async associate(input: T.WorkflowAssociationInput): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null>> {
    return this.db.transaction(tx => applyWorkflowAssociation(tx, input))
  }

  /** Import each currently registered sealed template once; missing capabilities leave an editable draft. */
  async importTemplates(): Promise<void> {
    for (const [key, template] of Object.entries(this.registry.snapshot().templates)) {
      const graph = parsedGraph(template.graph)
      const created = await this.db.transaction(async (tx) => {
        const existing = (await tx.all('definition')).find(row => row.sourceTemplateKey === key)
        if (existing) return existing.revision === 1 && existing.currentVersion === null ? existing : null
        const issues = validateDefinitionGraph(graph)
        if (issues.length)
          throw new RemoteError(
            'business-workflow/invalid-input',
            'A registered workflow template has an invalid graph',
            { issues: issues.map(issue => issue.message) },
          )
        const now = new Date().toISOString(),
          id = brandString<T.WorkflowDefinitionId>(randomUUID())
        const value: T.WorkflowDefinition = {
          id,
          revision: 1,
          title: template.nameKey ?? key,
          description: template.descriptionKey ?? '',
          graph,
          status: 'draft',
          currentVersion: null,
          sourceTemplateKey: brandString<T.WorkflowContributionId>(key),
          createdAt: now,
          updatedAt: now,
        }
        await tx.put('definition', id, value)
        return value
      })
      if (created) await this.publish(created.id, created.revision)
    }
  }
}
