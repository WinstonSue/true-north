/** Reversible provider admission, schema validation and immutable capability pins. */
import { Ajv, type ValidateFunction } from 'ajv'
import { brandString } from '@deepseek-ai/dsh-brand'
import { deepEqualJson, deepFreeze } from '@deepseek-ai/dsh-util-values'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type * as T from './types.ts'

interface ProviderEntry {
  provider: T.WorkflowProvider
  closed: boolean
  lifetime: AbortController
  active: Set<Promise<unknown>>
}

/** Provider code and validator caches belong to one workflow plugin instance. */
export class WorkflowRegistry {
  private readonly providers = new Map<string, ProviderEntry>()
  private readonly ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false })
  private readonly validators = new WeakMap<T.JsonSchemaObject, ValidateFunction>()
  constructor(private readonly report: (error: unknown) => void) {}

  /**
   * Qualify a provider-local capability name.
   * @param namespace - Provider namespace.
   * @param localId - Provider-local capability name.
   * @returns a qualified stable capability identity.
   */
  key(namespace: string, localId: string): T.WorkflowContributionId {
    return brandString<T.WorkflowContributionId>(`${namespace}.${localId}`)
  }

  /**
   * Admit a provider until disposal; disposal prevents new calls, aborts and drains admitted handlers.
   * @param provider - Metadata and execution owned by one native plugin.
   * @returns async disposer, which completes before the provider's dependencies can be released.
   */
  register(provider: T.WorkflowProvider): () => Promise<void> {
    if (!provider.namespace || provider.namespace.includes('.') || this.providers.has(provider.namespace))
      throw new Error(`Workflow namespace is invalid or already registered: ${provider.namespace}`)
    for (const spec of Object.values(provider.commands ?? {})) {
      if (!spec.readOnly && spec.idempotent === false) throw new Error('Workflow writes require durable idempotency')
      this.compile(spec.inputSchema)
      if (spec.outputSchema) this.compile(spec.outputSchema)
    }
    for (const spec of Object.values(provider.events ?? {})) this.compile(spec.payloadSchema)
    for (const spec of Object.values(provider.workspaces ?? {})) this.compile(spec.inputSchema)
    for (const spec of Object.values(provider.externals ?? {})) {
      this.compile(spec.inputSchema)
      if (spec.outputSchema) this.compile(spec.outputSchema)
    }
    const commands = Object.fromEntries(
      Object.entries(provider.commands ?? {}).map(([id, command]) => {
        const { execute, readCurrent, ...metadata } = command
        return [id, { ...deepFreeze(structuredClone(metadata)), execute, ...(readCurrent ? { readCurrent } : {}) }]
      }),
    )
    const owned: T.WorkflowProvider = {
      namespace: provider.namespace,
      commands,
      events: deepFreeze(structuredClone(provider.events ?? {})),
      workspaces: deepFreeze(structuredClone(provider.workspaces ?? {})),
      templates: deepFreeze(structuredClone(provider.templates ?? {})),
      resources: Object.fromEntries(
        Object.entries(provider.resources ?? {}).map(([kind, contribution]) => {
          if (!kind || kind.includes('.')) throw new Error(`Invalid Workflow resource kind: ${kind}`)
          const { search, resolve, ...metadata } = contribution
          return [kind, { ...deepFreeze(structuredClone(metadata)), search, resolve }]
        }),
      ),
    }
    owned.workspaceSources = Object.fromEntries(
      Object.entries(provider.workspaceSources ?? {}).map(([kind, source]) => {
        if (!kind || kind.includes('.')) throw new Error(`Invalid Workflow workspace source: ${kind}`)
        return [kind, { resolve: source.resolve }]
      }),
    )
    owned.externals = Object.fromEntries(
      Object.entries(provider.externals ?? {}).map(([id, contribution]) => {
        const { submit, observe, ...metadata } = contribution
        return [id, { ...deepFreeze(structuredClone(metadata)), submit, observe }]
      }),
    )
    const entry: ProviderEntry = { provider: owned, closed: false, lifetime: new AbortController(), active: new Set() }
    this.providers.set(provider.namespace, entry)
    return async () => {
      entry.closed = true
      if (this.providers.get(provider.namespace) === entry) this.providers.delete(provider.namespace)
      entry.lifetime.abort()
      await Promise.allSettled([...entry.active])
    }
  }

  private compile(schema: T.JsonSchemaObject): ValidateFunction {
    let validate = this.validators.get(schema)
    if (!validate) {
      validate = this.ajv.compile(schema)
      this.validators.set(schema, validate)
    }
    return validate
  }

  /**
   * Validate a JSON value without coercion.
   * @param schema - Registered or pinned JSON Schema.
   * @param value - Candidate input or output.
   * @returns actionable schema diagnostics without coercing the value.
   */
  validate(schema: T.JsonSchemaObject, value: unknown): string[] {
    const validate = this.compile(schema)
    return validate(value)
      ? []
      : (validate.errors ?? []).map(error => `${error.instancePath || '/'} ${error.message ?? error.keyword}`)
  }

  /**
   * Read a detached, committed view.
   * @returns detached metadata; executable callbacks never enter persisted records or the SDK.
   */
  snapshot(): T.WorkflowCatalogSnapshot {
    const snapshot: T.WorkflowCatalogSnapshot = {
      commands: {},
      events: {},
      workspaces: {},
      templates: {},
      resources: {},
    }
    for (const { provider, closed } of this.providers.values()) {
      if (closed) continue
      for (const [localId, spec] of Object.entries(provider.commands ?? {})) {
        const { execute: _execute, readCurrent: _readCurrent, ...metadata } = spec
        snapshot.commands[this.key(provider.namespace, localId)] = structuredClone(metadata)
      }
      for (const [localId, spec] of Object.entries(provider.events ?? {}))
        snapshot.events[this.key(provider.namespace, localId)] = structuredClone(spec)
      for (const [localId, spec] of Object.entries(provider.workspaces ?? {}))
        snapshot.workspaces[this.key(provider.namespace, localId)] = structuredClone(spec)
      for (const [localId, contribution] of Object.entries(provider.externals ?? {})) {
        const { submit: _submit, observe: _observe, ...metadata } = contribution
        snapshot.externals ??= {}
        snapshot.externals[this.key(provider.namespace, localId)] = structuredClone(metadata)
      }
      for (const [localId, spec] of Object.entries(provider.templates ?? {}))
        snapshot.templates[this.key(provider.namespace, localId)] = structuredClone(spec)
      for (const [kind, spec] of Object.entries(provider.resources ?? {})) {
        const { search: _search, resolve: _resolve, ...metadata } = spec
        snapshot.resources[`${provider.namespace}.${kind}`] = structuredClone(metadata)
      }
    }
    return snapshot
  }

  /**
   * Read an existing suggestion without acquiring its confirmation executor.
   * @param reference - Qualified reader and its opaque record identity.
   * @param signal - Admitting workflow operation lifetime.
   * @returns a detached current suggestion, or null after removal.
   */
  resolveWorkspace(
    reference: T.WorkflowSourceWorkspaceRef,
    signal: AbortSignal,
  ): Promise<T.WorkflowSourceWorkspace | null> {
    const [namespace, kind] = reference.source.split('.')
    if (!namespace || !kind || reference.source.split('.').length !== 2)
      throw new RemoteError('business-workflow/invalid-input', 'Choose a registered workspace reader', {
        issues: ['workspace-source'],
      })
    return this.resourceRead(
      namespace,
      kind,
      signal,
      provider =>
        provider.workspaceSources && Object.hasOwn(provider.workspaceSources, kind)
          ? provider.workspaceSources[kind]
          : undefined,
      async (handler, lifetime) => structuredClone(await handler.resolve(reference.id, lifetime)),
    )
  }

  private async resourceRead<Handler, Value>(
    namespace: string,
    kind: string,
    signal: AbortSignal,
    select: (provider: T.WorkflowProvider) => Handler | undefined,
    read: (handler: Handler, signal: AbortSignal) => Promise<Value>,
  ): Promise<Value> {
    const entry = this.providers.get(namespace)
    const handler = entry ? select(entry.provider) : undefined
    if (!entry || entry.closed || !handler)
      throw new RemoteError('business-workflow/resource-unavailable', 'The business resource provider is unavailable', {
        namespace,
        kind,
      })
    const lifetime = AbortSignal.any([signal, entry.lifetime.signal])
    const operation = Promise.resolve().then(() => {
      lifetime.throwIfAborted()
      return read(handler, lifetime)
    })
    entry.active.add(operation)
    try {
      const value = await operation
      lifetime.throwIfAborted()
      return value
    } catch (error) {
      if (entry.lifetime.signal.aborted)
        throw new RemoteError(
          'business-workflow/resource-unavailable',
          'The business resource provider is unavailable',
          { namespace, kind },
          { cause: error },
        )
      if (signal.aborted) signal.throwIfAborted()
      if (remoteErrorOf(error)) throw error
      throw new RemoteError(
        'business-workflow/resource-read',
        'Business resources could not be read',
        {},
        { cause: error },
      )
    } finally {
      entry.active.delete(operation)
    }
  }

  /**
   * Search one domain-owned resource kind under the provider lifetime.
   * @param kindId - Qualified resource kind.
   * @param query - Bounded search text and page selection.
   * @param signal - Workflow service lifetime.
   * @returns detached named resources with server-owned namespace and kind.
   */
  searchResources(
    kindId: T.WorkflowResourceKindId,
    query: { text: string; offset: number; limit: number },
    signal: AbortSignal,
  ): Promise<T.WorkflowResourcePage> {
    const dot = kindId.indexOf('.'),
      namespace = kindId.slice(0, dot),
      kind = kindId.slice(dot + 1)
    return this.resourceRead(
      namespace,
      kind,
      signal,
      provider =>
        provider.resources && Object.hasOwn(provider.resources, kind) ? provider.resources[kind] : undefined,
      async (handler, lifetime) => {
        const result = await handler.search({ ...query }, lifetime)
        if (
          result.items.length > query.limit ||
          new Set(result.items.map(item => item.id)).size !== result.items.length ||
          (result.nextOffset !== null &&
            (!Number.isSafeInteger(result.nextOffset) || result.nextOffset <= query.offset))
        )
          throw new RemoteError('business-workflow/resource-read', 'The resource provider returned an invalid page', {})
        return {
          nextOffset: result.nextOffset,
          items: result.items.map(({ id, ...name }) => ({ ...structuredClone(name), owner: { namespace, kind, id } })),
        }
      },
    )
  }

  /**
   * Resolve a selected or already associated business resource.
   * @param owner - Exact resource identity.
   * @param signal - Workflow service lifetime.
   * @returns its detached name, or null after removal; an unavailable provider remains a distinct failure.
   */
  resolveResource(owner: T.WorkflowResourceOwner, signal: AbortSignal): Promise<T.WorkflowResourceOption | null> {
    return this.resourceRead(
      owner.namespace,
      owner.kind,
      signal,
      provider =>
        provider.resources && Object.hasOwn(provider.resources, owner.kind)
          ? provider.resources[owner.kind]
          : undefined,
      async (handler, lifetime) => {
        const value = await handler.resolve(owner.id, lifetime)
        if (!value) return null
        if (value.id !== owner.id)
          throw new RemoteError(
            'business-workflow/resource-read',
            'The resource provider returned a different identity',
            {},
          )
        const { id: _id, ...name } = value
        return { ...structuredClone(name), owner: { ...owner } }
      },
    )
  }

  /**
   * Read capability metadata for validation and presentation.
   * @param pins - Serializable capability metadata.
   * @returns the graph validator's read-only lookup view.
   */
  catalog(pins: T.WorkflowPins = this.snapshot()): T.WorkflowPrimitiveCatalog {
    return {
      commands: new Map(Object.entries(pins.commands)),
      events: new Map(Object.entries(pins.events)),
      workspaces: new Map(Object.entries(pins.workspaces)),
      externals: new Map(Object.entries(pins.externals ?? {})),
      interactions: new Set(),
    }
  }

  /**
   * Freeze graph capabilities and their registered inverses.
   * @param graph - Validated graph to freeze.
   * @returns only its event, steps and compensation metadata.
   */
  pin(graph: T.WorkflowDefinitionGraph): T.WorkflowPins {
    const all = this.snapshot(),
      pins: T.WorkflowPins = { events: {}, commands: {}, workspaces: {} }
    const event = all.events[graph.start.eventContributionId]
    if (event) pins.events[graph.start.eventContributionId] = event
    for (const node of graph.nodes) {
      const command = all.commands[node.contributionId],
        workspace = all.workspaces[node.contributionId]
      if (command) {
        pins.commands[node.contributionId] = command
        const inverse = command.compensate ? all.commands[command.compensate] : undefined
        if (command.compensate && inverse) pins.commands[command.compensate] = inverse
      }
      if (workspace) pins.workspaces[node.contributionId] = workspace
      const external = node.kind === 'external' ? all.externals?.[node.contributionId] : undefined
      if (external) {
        pins.externals ??= {}
        pins.externals[node.contributionId] = external
      }
    }
    for (const [id, workspace] of Object.entries(all.workspaces))
      if (pins.commands[workspace.producesCommand]) pins.workspaces[id] = workspace
    return deepFreeze(pins)
  }

  /**
   * Invoke an external provider only while its pinned schemas remain available.
   * @param id - Qualified external capability.
   * @param pinned - Immutable submission and result schemas.
   * @param signal - Owning workflow lifetime.
   * @param kind - Accepted submissions retain their reference during disposal; observations discard late reads.
   * @param call - Short durable submission or observation.
   * @returns Availability or the provider result; disposal aborts and drains the admitted call.
   */
  async invokeExternal<Value>(
    id: T.WorkflowContributionId,
    pinned: T.WorkflowExternalContribution,
    signal: AbortSignal,
    kind: 'submit' | 'observe',
    call: (handler: T.WorkflowExternalHandler, signal: AbortSignal) => Promise<Value>,
  ): Promise<{ available: true; value: Value } | { available: false; reason: string }> {
    const dot = id.indexOf('.'), entry = this.providers.get(id.slice(0, dot))
    if (!entry || entry.closed) return { available: false, reason: 'pluginMissing' }
    const handler = entry.provider.externals?.[id.slice(dot + 1)]
    if (!handler) return { available: false, reason: 'handlerMissing' }
    if (!deepEqualJson(
      { inputSchema: handler.inputSchema, outputSchema: handler.outputSchema ?? null },
      { inputSchema: pinned.inputSchema, outputSchema: pinned.outputSchema ?? null },
    )) return { available: false, reason: 'capabilityChanged' }
    const lifetime = AbortSignal.any([signal, entry.lifetime.signal])
    const operation = Promise.resolve().then(() => {
      lifetime.throwIfAborted()
      return call(handler, lifetime)
    })
    entry.active.add(operation)
    try {
      const value = await operation
      if (kind === 'observe' && lifetime.aborted) {
        if (signal.aborted) signal.throwIfAborted()
        return { available: false, reason: 'pluginDisabled' }
      }
      return { available: true, value }
    } catch (error) {
      if (kind === 'observe' && entry.lifetime.signal.aborted && !signal.aborted) return { available: false, reason: 'pluginDisabled' }
      throw error
    } finally {
      entry.active.delete(operation)
    }
  }

  private command(
    id: T.WorkflowContributionId,
    pinned?: T.WorkflowCommandContribution,
  ):
    | { entry: ProviderEntry; handler: T.WorkflowCommandContribution & T.WorkflowCommandHandler }
    | T.WorkflowCommandResult {
    const dot = id.indexOf('.'),
      entry = this.providers.get(id.slice(0, dot))
    if (!entry || entry.closed) return { status: 'unavailable', reason: 'pluginMissing' }
    const handler = entry.provider.commands?.[id.slice(dot + 1)]
    if (!handler) return { status: 'unavailable', reason: 'handlerMissing' }
    if (pinned) {
      const { inputSchema, outputSchema = null, compensate = null, readOnly = false, idempotent = true } = handler
      if (
        !deepEqualJson(
          { inputSchema, outputSchema, compensate, readOnly, idempotent },
          {
            inputSchema: pinned.inputSchema,
            outputSchema: pinned.outputSchema ?? null,
            compensate: pinned.compensate ?? null,
            readOnly: pinned.readOnly ?? false,
            idempotent: pinned.idempotent ?? true,
          },
        )
      )
        return { status: 'unavailable', reason: 'capabilityChanged' }
    }
    return { entry, handler }
  }

  /**
   * Invoke only an admitted provider, outside the workflow transaction.
   * @param id - Qualified command identity.
   * @param input - Exact persisted input, detached before delivery to provider code.
   * @param context - Durable identities and operation lifetime.
   * @param pinned - Expected executable metadata of a published graph.
   * @returns domain decision or unknown outcome; a thrown provider call never becomes a known no-write failure.
   */
  async invoke(
    id: T.WorkflowContributionId,
    input: T.WorkflowFields,
    context: T.WorkflowCommandContext,
    pinned?: T.WorkflowCommandContribution,
  ): Promise<T.WorkflowCommandResult> {
    const admitted = this.command(id, pinned)
    if ('status' in admitted) return admitted
    const signal = AbortSignal.any([context.signal, admitted.entry.lifetime.signal])
    const operation = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return admitted.handler.execute(structuredClone(input), { ...context, signal })
    })
    admitted.entry.active.add(operation)
    try {
      return await operation
    } catch (error) {
      this.report(error)
      return { status: 'unconfirmed', reason: 'execution' }
    } finally {
      admitted.entry.active.delete(operation)
    }
  }

  /**
   * Check whether a command can independently inspect its current resource.
   * @param id - Command with a code-owned current-resource reader.
   * @returns whether accepting a current version can be independently verified.
   */
  canReadCurrent(id: T.WorkflowContributionId): boolean {
    const value = this.command(id)
    return !('status' in value) && value.handler.readCurrent !== undefined
  }

  /**
   * Inspect the current resource through its owning provider.
   * @param id - Command with a current-resource reader.
   * @param uri - Reviewed target.
   * @returns the current resource or absence; provider failures remain visible to the caller.
   */
  async readCurrent(
    id: T.WorkflowContributionId,
    uri: string,
  ): Promise<{ resource: T.ResourceRef; output: import('@deepseek-ai/dsh-util-values').JsonValue } | null> {
    const admitted = this.command(id)
    if ('status' in admitted || !admitted.handler.readCurrent) return null
    const operation = admitted.handler.readCurrent(uri)
    admitted.entry.active.add(operation)
    try {
      return await operation
    } finally {
      admitted.entry.active.delete(operation)
    }
  }
}
