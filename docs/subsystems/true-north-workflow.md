# Business workflows

English | [中文](true-north-workflow.zh.md)

Types for published business graphs, confirmation workspaces, exact command attempts and independent composition drafts. The [package reference](../../packages/true-north/true-north-workflow/README.md) owns execution and recovery rules. This service is independent of the [Agent workflow engine](workflow.md).

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `WorkflowFields`

```ts type-equiv
/** Lossless JSON fields crossing the native SDK. */
type WorkflowFields = Record<string, JsonValue>
```

### `JsonSchemaObject`

```ts type-equiv
/** JSON Schema metadata; execution validates it before invoking a capability. */
type JsonSchemaObject = WorkflowFields
```

### `WorkflowDefinitionId`

```ts type-equiv
/** Workflow draft identity. */
type WorkflowDefinitionId = Branded<'TrueNorthWorkflowDefinitionId'>
```

### `WorkflowPlanId`

```ts type-equiv
/** Materialized execution identity. */
type WorkflowPlanId = Branded<'TrueNorthWorkflowPlanId'>
```

### `WorkflowAssociationId`

```ts type-equiv
/** Resource-to-definition association identity. */
type WorkflowAssociationId = Branded<'TrueNorthWorkflowAssociationId'>
```

### `WorkflowEventId`

```ts type-equiv
/** Durable event identity shared by duplicate delivery attempts. */
type WorkflowEventId = Branded<'TrueNorthWorkflowEventId'>
```

### `WorkflowAttemptId`

```ts type-equiv
/** One persisted command execution identity. */
type WorkflowAttemptId = Branded<'TrueNorthWorkflowAttemptId'>
```

### `WorkflowCommandKey`

```ts type-equiv
/** Exact command-input retry identity. */
type WorkflowCommandKey = Branded<'TrueNorthWorkflowCommandKey'>
```

### `WorkflowAssociationCommandId`

```ts type-equiv
/** Exact retry identity of one reviewed user association request. */
type WorkflowAssociationCommandId = Branded<'TrueNorthWorkflowAssociationCommandId'>
```

### `WorkflowWorkspaceId`

```ts type-equiv
/** Confirmation workspace identity within a plan. */
type WorkflowWorkspaceId = Branded<'TrueNorthWorkflowWorkspaceId'>
```

### `WorkflowTicketId`

```ts type-equiv
/** Conflict requiring an explicit user decision. */
type WorkflowTicketId = Branded<'TrueNorthWorkflowTicketId'>
```

### `WorkflowContributionId`

```ts type-equiv
/** Qualified capability name, such as expense.createTransaction. */
type WorkflowContributionId = Branded<'TrueNorthWorkflowContributionId'>
```

### `WorkflowOwnerResourceId`

```ts type-equiv
/** A business resource id, interpreted by its owning namespace and kind. */
type WorkflowOwnerResourceId = Branded<'TrueNorthWorkflowOwnerResourceId'>
```

### `WorkflowResourceKindId`

```ts type-equiv
/** Qualified resource-picker identity, distinct from executable capabilities. */
type WorkflowResourceKindId = Branded<'TrueNorthWorkflowResourceKindId'>
```

### `WorkflowCompositionId`

```ts type-equiv
/** One-off composition draft identity, independent of published definitions. */
type WorkflowCompositionId = Branded<'TrueNorthWorkflowCompositionId'>
```

### `WorkflowWorkspaceSourceId`

```ts type-equiv
/** Qualified reader of externally owned confirmation workspaces. */
type WorkflowWorkspaceSourceId = Branded<'TrueNorthWorkflowWorkspaceSourceId'>
```

### `WorkflowSourceWorkspaceId`

```ts type-equiv
/** Opaque reference interpreted only by the registered workspace reader. */
type WorkflowSourceWorkspaceId = Branded<'TrueNorthWorkflowSourceWorkspaceId'>
```

### `WorkflowSourceWorkspaceRef`

```ts type-equiv
/** Existing suggestion selected for a one-off composition. */
interface WorkflowSourceWorkspaceRef {
  source: WorkflowWorkspaceSourceId
  id: WorkflowSourceWorkspaceId
}
```

### `WorkflowSourceWorkspace`

```ts type-equiv
/** Detached current suggestion state; the workflow does not own its confirmation executor. */
interface WorkflowSourceWorkspace {
  title: string
  kind: string
  revision: number
  phase: 'draft' | 'committing' | 'applied' | 'dismissed'
  input: WorkflowFields
  receipt: { resource: ResourceRef; output: WorkflowFields } | null
}
```

### `WorkflowWorkspaceSource`

```ts type-equiv
/** Lifecycle-owned read of an existing suggestion; it cannot create or confirm one. */
interface WorkflowWorkspaceSource {
  resolve: (id: WorkflowSourceWorkspaceId, signal: AbortSignal) => Promise<WorkflowSourceWorkspace | null>
}
```

### `WorkflowQueuedCommand`

```ts type-equiv
/** One command in an ordered edge queue, with explicit fixed values and assignments. */
interface WorkflowQueuedCommand {
  commandId: WorkflowContributionId
  input: WorkflowFields
  /** Sources address nodes.<key>.input/output/resource or previous.output/resource; targets address input. */
  bindings: WorkflowBinding[]
}
```

### `WorkflowCompositionNode`

```ts type-equiv
/** Existing suggestion node; its domain retains the sole confirmation action. */
interface WorkflowCompositionNode {
  key: string
  workspace: WorkflowSourceWorkspaceRef
}
```

### `WorkflowCompositionEdge`

```ts type-equiv
/** Ordered commands connecting two independently confirmed suggestions. */
interface WorkflowCompositionEdge {
  key: string
  from: string
  to: string
  commands: WorkflowQueuedCommand[]
  /** Optional registered confirmation for the first queued command. */
  interactionId?: WorkflowContributionId
}
```

### `WorkflowCompositionInput`

```ts type-equiv
/** Editable one-off intent; creating it never authorizes a queued business write. */
interface WorkflowCompositionInput {
  title: string
  nodes: WorkflowCompositionNode[]
  edges: WorkflowCompositionEdge[]
}
```

### `WorkflowCompositionDraft`

```ts type-equiv
/** Durable one-off draft and the code-owned command metadata selected at its last save. */
interface WorkflowCompositionDraft extends WorkflowCompositionInput {
  id: WorkflowCompositionId
  revision: number
  pins: WorkflowPins
  createdAt: string
  updatedAt: string
}
```

### `ResourceRef`

```ts type-equiv
/** Monotonic version supplied by the business resource owner. */
interface ResourceRef {
  uri: string
  revision: string
}
```

### `WorkflowResourceOwner`

```ts type-equiv
/** Owning business object or an explicit parent fallback for association lookup. */
interface WorkflowResourceOwner {
  namespace: string
  kind: string
  id: WorkflowOwnerResourceId
}
```

### `WorkflowPrimitivePresentation`

```ts type-equiv
/** Domain-owned localization keys retained as capability metadata. */
interface WorkflowPrimitivePresentation {
  nameKey?: string
  descriptionKey?: string
  keywords?: string[]
}
```

### `WorkflowResourceContribution`

```ts type-equiv
/** Localized category of business resources available for association. */
interface WorkflowResourceContribution {
  nameKey: string
  descriptionKey?: string
}
```

### `WorkflowResourceRecord`

```ts type-equiv
/** Domain-provided name and neutral record details; fixed names use a locale key. */
interface WorkflowResourceRecord {
  id: WorkflowOwnerResourceId
  title: string
  titleKey?: string
  detail?: string
}
```

### `WorkflowResourceOption`

```ts type-equiv
/** Detached selectable resource whose owner is supplied by its registered namespace and kind. */
interface WorkflowResourceOption extends Omit<WorkflowResourceRecord, 'id'> {
  owner: WorkflowResourceOwner
}
```

### `WorkflowResourcePage`

```ts type-equiv
/** Bounded search over one resource kind; null ends pagination. */
interface WorkflowResourcePage {
  items: WorkflowResourceOption[]
  nextOffset: number | null
}
```

### `WorkflowResourceHandler`

```ts type-equiv
/** Code-owned resource reads; removal aborts and drains admitted reads. */
interface WorkflowResourceHandler {
  search: (
    query: { text: string; offset: number; limit: number },
    signal: AbortSignal,
  ) => Promise<{ items: WorkflowResourceRecord[]; nextOffset: number | null }>
  resolve: (id: WorkflowOwnerResourceId, signal: AbortSignal) => Promise<WorkflowResourceRecord | null>
}
```

### `WorkflowCommandContribution`

```ts type-equiv
/** Registered read or idempotent write, with a separately registered inverse. */
interface WorkflowCommandContribution extends WorkflowPrimitivePresentation {
  readOnly?: boolean
  idempotent?: boolean
  inputSchema: JsonSchemaObject
  outputSchema?: JsonSchemaObject
  compensate?: WorkflowContributionId
}
```

### `WorkflowEventContribution`

```ts type-equiv
/** Domain event payload declaration. */
interface WorkflowEventContribution extends WorkflowPrimitivePresentation {
  payloadSchema: JsonSchemaObject
}
```

### `WorkflowWorkspaceContribution`

```ts type-equiv
/** User confirmation paired with exactly one command. */
interface WorkflowWorkspaceContribution extends WorkflowPrimitivePresentation {
  inputSchema: JsonSchemaObject
  producesCommand: WorkflowContributionId
}
```

### `WorkflowNodeKind`

```ts type-equiv
/** Node kinds retained by the editor; publication rejects unsupported execution semantics. */
type WorkflowNodeKind = 'event' | 'command' | 'interaction' | 'workspace' | 'external'
```

### `WorkflowDefinitionNode`

```ts type-equiv
/** One user-authored graph step. */
interface WorkflowDefinitionNode {
  key: string
  kind: WorkflowNodeKind
  contributionId: WorkflowContributionId
  config?: WorkflowFields
}
```

### `WorkflowDefinitionEdge`

```ts type-equiv
/** Unconditional dependency; conditions remain draft-only. */
interface WorkflowDefinitionEdge {
  key: string
  from: string
  to: string
  condition?: JsonValue
}
```

### `WorkflowBinding`

```ts type-equiv
/** Qualified source and destination field paths. */
interface WorkflowBinding {
  from: string
  to: string
}
```

### `WorkflowDefinitionGraph`

```ts type-equiv
/** Shared graph used by publication, execution and the editor. */
interface WorkflowDefinitionGraph {
  schemaVersion: 1
  start: { eventContributionId: WorkflowContributionId; filter?: WorkflowFields }
  nodes: WorkflowDefinitionNode[]
  edges: WorkflowDefinitionEdge[]
  bindings: WorkflowBinding[]
  rollbackPolicy: 'confirmThenCompensate'
  layout?: { positions?: Record<string, { x: number; y: number }> }
}
```

### `WorkflowDefinitionIssue`

```ts type-equiv
/** Schema and dependency errors with stable UI-owned localization codes. */
interface WorkflowDefinitionIssue {
  code:
    | 'empty-graph'
    | 'duplicate-node'
    | 'duplicate-edge'
    | 'unknown-endpoint'
    | 'cycle'
    | 'self-loop'
    | 'unknown-start-event'
    | 'unknown-contribution'
    | 'kind-mismatch'
    | 'missing-compensate'
    | 'invalid-binding'
    | 'duplicate-connection'
    | 'unreachable-node'
    | 'unsupported-semantics'
    | 'invalid-workspace-pair'
    | 'unknown-field'
    | 'not-upstream'
    | 'incompatible-field'
    | 'missing-input'
    | 'conflicting-input'
    | 'invalid-input'
    | 'invalid-schema'
  message: string
  nodeKey?: string | undefined
  edgeKey?: string | undefined
  field?: string | undefined
  bindingIndex?: number | undefined
}
```

### `WorkflowPrimitiveCatalog`

```ts type-equiv
/** Current registered capability metadata used by graph validation. */
interface WorkflowPrimitiveCatalog {
  events: Map<string, WorkflowEventContribution>
  commands: Map<string, WorkflowCommandContribution>
  interactions: Set<string>
  workspaces: Map<string, WorkflowWorkspaceContribution>
  externals?: Map<string, WorkflowExternalContribution>
}
```

### `WorkflowPins`

```ts type-equiv
/** Serializable capability metadata pinned into each published version and plan. */
interface WorkflowPins {
  events: Record<string, WorkflowEventContribution>
  commands: Record<string, WorkflowCommandContribution>
  workspaces: Record<string, WorkflowWorkspaceContribution>
  externals?: Record<string, WorkflowExternalContribution>
}
```

### `WorkflowTemplateContribution`

```ts type-equiv
/** A sealed template copied to an editable definition. */
interface WorkflowTemplateContribution extends WorkflowPrimitivePresentation {
  graph: WorkflowDefinitionGraph
}
```

### `WorkflowEmittedEvent`

```ts type-equiv
/** Stable event emitted with a committed command receipt. */
interface WorkflowEmittedEvent {
  localId: string
  payload?: WorkflowFields
  source?: ResourceRef
  owners?: WorkflowResourceOwner[]
}
```

### `WorkflowCommandResult`

```ts type-equiv
/** A committed result, a known no-write decision, or an explicitly unknown outcome. */
type WorkflowCommandResult =
  | { status: 'applied'; resource?: ResourceRef; output?: JsonValue; events?: WorkflowEmittedEvent[] }
  | {
    status: 'noop'
    reason: 'alreadyApplied' | 'idempotentReplay'
    resource?: ResourceRef
    output?: JsonValue
    events?: WorkflowEmittedEvent[]
  }
  | {
    status: 'conflict'
    reason: string
    resource?: ResourceRef
    current?: JsonValue
    expectedRevision?: string
    actualRevision?: string
  }
  | { status: 'rejected'; reason: string; code: 'precondition' | 'validation' | 'idempotencyCollision' | 'policy' }
  | { status: 'notFound'; uri?: string }
  | { status: 'unavailable'; reason: 'pluginMissing' | 'handlerMissing' | 'pluginDisabled' | 'capabilityChanged' }
  | { status: 'unconfirmed'; reason: 'execution' | 'persistence' | 'invalid-result' }
```

### `WorkflowCommandContext`

```ts type-equiv
/** Immutable identities supplied to a domain command executor. */
interface WorkflowCommandContext {
  /** First admission time, retained for deterministic domain defaults on exact retries. */
  occurredAt: string
  attemptId: WorkflowAttemptId
  idempotencyKey: WorkflowCommandKey
  planId?: WorkflowPlanId
  nodeKey?: string
  workspaceId?: WorkflowWorkspaceId
  signal: AbortSignal
}
```

### `WorkflowCommandHandler`

```ts type-equiv
/** Code-owned execution; metadata never supplies an executable body. */
interface WorkflowCommandHandler {
  execute: (input: WorkflowFields, context: WorkflowCommandContext) => Promise<WorkflowCommandResult>
  readCurrent?: (uri: string) => Promise<{ resource: ResourceRef; output: JsonValue } | null>
}
```

### `WorkflowProvider`

```ts type-equiv
/** One provider's reversible capability contribution. */
interface WorkflowProvider {
  namespace: string
  commands?: Record<string, WorkflowCommandContribution & WorkflowCommandHandler>
  events?: Record<string, WorkflowEventContribution>
  workspaces?: Record<string, WorkflowWorkspaceContribution>
  templates?: Record<string, WorkflowTemplateContribution>
  resources?: Record<string, WorkflowResourceContribution & WorkflowResourceHandler>
  workspaceSources?: Record<string, WorkflowWorkspaceSource>
  externals?: Record<string, WorkflowExternalContribution & WorkflowExternalHandler>
}
```

### `WorkflowCatalogSnapshot`

```ts type-equiv
/** Current catalog plus availability for native presentation. */
interface WorkflowCatalogSnapshot extends WorkflowPins {
  templates: Record<string, WorkflowTemplateContribution>
  resources: Record<string, WorkflowResourceContribution>
}
```

### `WorkflowDefinition`

```ts type-equiv
/** Definition draft whose current published version remains immutable. */
interface WorkflowDefinition {
  id: WorkflowDefinitionId
  revision: number
  title: string
  description: string
  graph: WorkflowDefinitionGraph
  status: 'draft' | 'published'
  currentVersion: number | null
  sourceTemplateKey: WorkflowContributionId | null
  createdAt: string
  updatedAt: string
}
```

### `WorkflowDefinitionVersion`

```ts type-equiv
/** Immutable graph and capability metadata selected at publication. */
interface WorkflowDefinitionVersion {
  definitionId: WorkflowDefinitionId
  version: number
  graph: WorkflowDefinitionGraph
  pins: WorkflowPins
  publishedAt: string
}
```

### `WorkflowAssociation`

```ts type-equiv
/** Resource-triggered selection of the latest or a pinned published version. */
interface WorkflowAssociation {
  id: WorkflowAssociationId
  revision: number
  owner: WorkflowResourceOwner
  definitionId: WorkflowDefinitionId
  versionPolicy: 'latest_published' | 'pinned'
  pinnedVersion: number | null
  enabled: boolean
}
```

### `WorkflowAssociationInput`

```ts type-equiv
/** Reviewed selection of a resource's future event-triggered workflow. */
interface WorkflowAssociationInput {
  owner: WorkflowResourceOwner
  expectedRevision: number | null
  definitionId: WorkflowDefinitionId | null
  versionPolicy: 'latest_published' | 'pinned'
  pinnedVersion: number | null
  enabled: boolean
}
```

### `WorkflowPlanStatus`

```ts type-equiv
/** Authoritative execution status. */
type WorkflowPlanStatus =
  | 'running'
  | 'awaiting_interaction'
  | 'waiting_external'
  | 'conflict'
  | 'completed'
  | 'partial'
  | 'cancelled'
  | 'rolling_back'
  | 'rolled_back'
  | 'blocked_plugin'
  | 'result_unknown'
```

### `WorkflowPlan`

```ts type-equiv
/** One frozen graph execution. */
interface WorkflowPlan {
  id: WorkflowPlanId
  revision: number
  origin: WorkflowPlanOrigin
  status: WorkflowPlanStatus
  graph: WorkflowExecutionGraph
  pins: WorkflowPins
  eventPayload: WorkflowFields
  startedAt: string
  completedAt: string | null
  rollbackStartedAt: string | null
  rollbackCompletedAt: string | null
  sourceDetachedAt: string | null
}
```

### `WorkflowNodeState`

```ts type-equiv
/** Durable state of a graph node; unknown outcomes retain its exact input. */
interface WorkflowNodeState {
  planId: WorkflowPlanId
  nodeKey: string
  status:
    | 'pending'
    | 'running'
    | 'waiting'
    | 'applied'
    | 'skipped'
    | 'compensating'
    | 'compensated'
    | 'conflict'
    | 'failed'
    | 'blocked'
    | 'unconfirmed'
  input: WorkflowFields | null
  output: JsonValue
  resource: ResourceRef | null
  lastResult: WorkflowCommandResult | null
  outputIssues: string[]
  compensationInput: WorkflowFields | null
  /** Last observed revision of an external source; absent on owned actions. */
  sourceRevision?: number
  /** Last observed human-readable source title, frozen with an adopted receipt. */
  sourceTitle?: string
  /** External-read failure, or null after a successful read; absent on owned actions. */
  sourceProblem?: WorkflowSourceProblem | null
  /** Durable operation reference; recovery observes it instead of submitting again. */
  externalReference?: string
  /** External waiting, failure or unknown-outcome detail; null after a successful read. */
  externalProblem?: string | null
}
```

### `WorkflowWorkspace`

```ts type-equiv
/** Reviewed fields and the paired command identity survive app restarts. */
interface WorkflowWorkspace {
  id: WorkflowWorkspaceId
  planId: WorkflowPlanId
  nodeKey: string
  contributionId: WorkflowContributionId
  commandId: WorkflowContributionId
  revision: number
  state: WorkflowFields
  status: 'pending' | 'open' | 'confirming' | 'adopted' | 'dismissed' | 'expired'
  adoptKey: WorkflowCommandKey
  submittedInput: WorkflowFields | null
  attemptId: WorkflowAttemptId | null
  openedAt: string | null
  adoptedAt: string | null
  lastResult: WorkflowCommandResult | null
}
```

### `WorkflowCommandAttempt`

```ts type-equiv
/** Persisted before command execution; settled no-write outcomes allow a reviewed correction. */
interface WorkflowCommandAttempt {
  id: WorkflowAttemptId
  commandId: WorkflowContributionId
  idempotencyKey: WorkflowCommandKey
  inputHash: string
  input: WorkflowFields
  status: 'running' | 'completed'
  result: WorkflowCommandResult | null
  planId: WorkflowPlanId | null
  nodeKey: string | null
  workspaceId: WorkflowWorkspaceId | null
  createdAt: string
  spec: WorkflowCommandContribution | null
}
```

### `WorkflowDomainEvent`

```ts type-equiv
/** Durable event and its ordered resource-owner fallback scopes. */
interface WorkflowDomainEvent {
  id: WorkflowEventId
  type: WorkflowContributionId
  payload: WorkflowFields
  source: ResourceRef | null
  owners: WorkflowResourceOwner[]
  occurredAt: string
  causationId: WorkflowAttemptId | null
  correlationId: WorkflowPlanId | null
}
```

### `WorkflowEventInput`

```ts type-equiv
/** Caller-supplied stable event identity; omission of time resolves once on first admission. */
interface WorkflowEventInput {
  id: WorkflowEventId
  type: WorkflowContributionId
  payload: WorkflowFields
  source?: ResourceRef
  owners: WorkflowResourceOwner[]
  occurredAt?: string
  causationId?: WorkflowAttemptId
  correlationId?: WorkflowPlanId
}
```

### `ConflictAction`

```ts type-equiv
/** Explicit conflict decisions; unsupported decisions are excluded from each ticket. */
type ConflictAction = 'retryWithRevision' | 'skipEdge' | 'cancelPlan' | 'acceptCurrent' | 'openInteraction'
```

### `WorkflowConflictTicket`

```ts type-equiv
/** User-visible evidence; diagnostic fields are redacted independently of authoritative command input. */
interface WorkflowConflictTicket {
  id: WorkflowTicketId
  revision: number
  planId: WorkflowPlanId
  nodeKey: string
  attemptId: WorkflowAttemptId | null
  commandId: WorkflowContributionId
  phase: 'command' | 'compensation'
  result: WorkflowCommandResult
  diagnostic: JsonValue
  allowedActions: ConflictAction[]
  status: 'open' | 'resolved'
  openedAt: string | null
}
```

### `WorkflowCommandRequest`

```ts type-equiv
/** Service-owned command dispatch; callers retain the same key and input after uncertainty. */
interface WorkflowCommandRequest {
  commandId: WorkflowContributionId
  input: WorkflowFields
  idempotencyKey: WorkflowCommandKey
  planId?: WorkflowPlanId
  nodeKey?: string
  workspaceId?: WorkflowWorkspaceId
}
```

### `WorkflowMutationResult`

```ts type-equiv
/** Optimistic user-action result without conflating missing records and transport failures. */
type WorkflowMutationResult<T> =
  | { status: 'updated'; value: T }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'notFound' }
  | { status: 'rejected'; issues: WorkflowDefinitionIssue[] }
```

### `WorkflowSnapshot`

```ts type-equiv
/** Complete committed view for the native workflow page. */
interface WorkflowSnapshot {
  /** Currently registered metadata; frozen plans keep their own execution pins. */
  catalog: WorkflowCatalogSnapshot
  /** Last background recovery failure; null after a successful recovery. */
  recoveryProblem: string | null
  definitions: WorkflowDefinition[]
  compositions: WorkflowCompositionDraft[]
  associations: WorkflowAssociation[]
  plans: WorkflowPlan[]
  nodes: WorkflowNodeState[]
  workspaces: WorkflowWorkspace[]
  tickets: WorkflowConflictTicket[]
  events: WorkflowDomainEvent[]
  deliveryProblems: { eventId: WorkflowEventId; attempts: number; status: 'pending' | 'failed'; message: string }[]
}
```

### `WorkflowScheduleTaskId`

```ts type-equiv
/** Durable identity of the task that admitted a scheduled run. */
type WorkflowScheduleTaskId = Branded<'WorkflowScheduleTaskId'>
```

### `WorkflowOccurrenceId`

```ts type-equiv
/** Stable invocation identity retained by the scheduler before dispatch. */
type WorkflowOccurrenceId = Branded<'WorkflowOccurrenceId'>
```

### `WorkflowScheduledStart`

```ts type-equiv
/** Frozen published selection supplied by a scheduler. */
interface WorkflowScheduledStart {
  taskId: WorkflowScheduleTaskId
  occurrenceId: WorkflowOccurrenceId
  scheduledAt: string
  definitionId: WorkflowDefinitionId
  definitionVersion: number
}
```

### `WorkflowPlanOrigin`

```ts type-equiv
/** Immutable published selection or explicitly approved one-off intent. */
type WorkflowPlanOrigin =
  | ({ kind: 'schedule' } & WorkflowScheduledStart)
  | {
    kind: 'automation'
    requestId: WorkflowCommandKey
    operationId: WorkflowAutomationOperationId
    definitionId: WorkflowDefinitionId
    definitionVersion: number
  }
  | {
    kind: 'event'
    definitionId: WorkflowDefinitionId
    definitionVersion: number
    associationId: WorkflowAssociationId
    triggerEventId: WorkflowEventId
  }
  | {
    kind: 'composition'
    compositionId: WorkflowCompositionId
    compositionRevision: number
    input: WorkflowCompositionInput
  }
```

### `WorkflowSourceNode`

```ts type-equiv
/** External confirmation is observed, never executed or compensated by this plan. */
interface WorkflowSourceNode {
  key: string
  kind: 'source'
  workspace: WorkflowSourceWorkspaceRef
}
```

### `WorkflowExecutionGraph`

```ts type-equiv
/** A frozen execution can wait for external receipts as well as run its own steps. */
interface WorkflowExecutionGraph extends Omit<WorkflowDefinitionGraph, 'start' | 'nodes'> {
  /** Null for a one-off composition; no synthetic domain event is created. */
  start: WorkflowDefinitionGraph['start'] | null
  nodes: (WorkflowDefinitionNode | WorkflowSourceNode)[]
}
```

### `WorkflowSourceProblem`

```ts type-equiv
/** Source-read disposition; clients localize the code and retain provider details for diagnostics. */
interface WorkflowSourceProblem {
  code: 'missing' | 'dismissed' | 'missingReceipt' | 'unavailable'
  detail?: string
}
```

### `WorkflowEventCursor`

```ts type-equiv
/** Opaque position in the committed business-event feed. */
type WorkflowEventCursor = Branded<'TrueNorthWorkflowEventCursor'>
```

### `WorkflowEventPage`

```ts type-equiv
/** Committed events in admission order; reading never acknowledges a domain outbox. */
interface WorkflowEventPage {
  events: { cursor: WorkflowEventCursor; event: WorkflowDomainEvent }[]
  nextCursor: WorkflowEventCursor
  /** Latest committed event, including when the requested page is empty. */
  headCursor: WorkflowEventCursor
}
```

### `WorkflowAutomationOperationId`

```ts type-equiv
/** Business automation operation that authorizes one published run. */
type WorkflowAutomationOperationId = Branded<'WorkflowAutomationOperationId'>
```

### `WorkflowPublishedStart`

```ts type-equiv
/** Stable caller-owned admission of a published graph, independent of Schedule and Session. */
interface WorkflowPublishedStart {
  requestId: WorkflowCommandKey
  definitionId: WorkflowDefinitionId
  definitionVersion: number
  payload: WorkflowFields
  source: { operationId: WorkflowAutomationOperationId }
}
```

### `WorkflowExternalContribution`

```ts type-equiv
/** Durable external work whose completion supplies data, without owning business compensation. */
interface WorkflowExternalContribution extends WorkflowPrimitivePresentation {
  inputSchema: JsonSchemaObject
  outputSchema?: JsonSchemaObject
}
```

### `WorkflowExternalObservation`

```ts type-equiv
/** A short read of an operation owned by its external provider. */
type WorkflowExternalObservation =
  | { status: 'pending'; reason?: string }
  | { status: 'completed'; output: JsonValue }
  | { status: 'failed' | 'unknown'; reason: string }
  | { status: 'cancelled'; reason?: string }
```

### `WorkflowExternalContext`

```ts type-equiv
/** One exact external request; retries retain the same identity and input. */
interface WorkflowExternalContext {
  idempotencyKey: WorkflowCommandKey
  planId: WorkflowPlanId
  nodeKey: string
  signal: AbortSignal
}
```

### `WorkflowExternalHandler`

```ts type-equiv
/** Submission acknowledges durable admission; observation must not wait for execution to finish. */
interface WorkflowExternalHandler {
  submit: (input: WorkflowFields, context: WorkflowExternalContext) => Promise<{ reference: string }>
  observe: (reference: string, signal: AbortSignal) => Promise<WorkflowExternalObservation>
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthworkflow--truenorthworkflow"></a>

### `ctx.trueNorthWorkflow` — `TrueNorthWorkflow`

Keep workflow state and command authority within one Cordis-owned runtime.

```ts cordis-catalog
/**
 * Register one business plugin until its owner disposes the contribution.
 * @param provider - One business plugin's executable contributions.
 * @returns disposer; the contributing plugin registers it as a Cordis effect.
 */
registerProvider(provider: T.WorkflowProvider): () => Promise<void>

/**
 * Read immutable published versions for explicit scheduling selections.
 * @param id - Definition whose versions are requested.
 * @returns Published versions in descending version order.
 */
@Remote publishedVersions(id: T.WorkflowDefinitionId): Promise<T.WorkflowDefinitionVersion[]>

/**
 * Accept an exact scheduler invocation without granting confirmation authority.
 * @param input - Persisted trigger identity and fixed published selection.
 * @returns The committed plan, including on exact retry.
 */
startScheduled(input: T.WorkflowScheduledStart): Promise<T.WorkflowPlan>

/**
 * Admit one authorized automation operation against an immutable published version.
 * @param input - Stable request, automation source and exact start-event payload.
 * @returns The durably accepted plan, including on unchanged retries; confirmations remain pending.
 */
startPublished(input: T.WorkflowPublishedStart): Promise<T.WorkflowPlan>

/** Coalesce a refresh after an external confirmation or operation changes; this grants no command authority. */
sourcesChanged(): void

/**
 * Activate one reviewed one-off revision without creating a published definition or domain event.
 * @param id - Reviewed composition draft.
 * @param revision - Exact approved draft revision.
 * @param confirmed - Explicit human approval of its queues and bindings.
 * @returns the frozen run or a no-write decision; adopted sources may then release queued commands.
 */
@Remote activateComposition( id: T.WorkflowCompositionId, revision: number, confirmed: boolean, ): Promise<T.WorkflowMutationResult<T.WorkflowPlan>>

/**
 * Save a one-off draft referring to existing suggestions; no queued action runs.
 * @param id - Caller-retained creation identity for exact retry.
 * @param input - Suggestion references and explicit ordered edge queues.
 * @returns the created draft, exact replay or conflicting creation identity.
 */
@Remote composeDraft( id: T.WorkflowCompositionId, input: T.WorkflowCompositionInput, ): Promise<T.WorkflowMutationResult<T.WorkflowCompositionDraft>>

/**
 * Replace one explicitly reviewed composition draft without authorizing its commands.
 * @param id - One-off draft identity.
 * @param revision - Exact revision the user reviewed.
 * @param input - Complete replacement intent.
 * @returns the saved draft or a no-write conflict.
 */
@Remote saveComposition( id: T.WorkflowCompositionId, revision: number, input: T.WorkflowCompositionInput, ): Promise<T.WorkflowMutationResult<T.WorkflowCompositionDraft>>

/**
 * Read one native composition draft, independent of published definitions.
 * @param id - One-off draft identity.
 * @returns the current detached draft, or null when absent.
 */
@Remote composition(id: T.WorkflowCompositionId): Promise<T.WorkflowCompositionDraft | null>

/**
 * Inspect an externally owned suggestion without creating another confirmation.
 * @param reference - Qualified reader and opaque source identity.
 * @returns current source state; missing records and unavailable readers remain distinct.
 */
@Remote sourceWorkspace(reference: T.WorkflowSourceWorkspaceRef): Promise<T.WorkflowSourceWorkspace | null>

/**
 * Commit an immutable domain event and its delivery work together.
 * @param input - Stable domain event and explicit resource-owner fallback scopes.
 * @returns its immutable admission, with atomic delivery work.
 */
emit(input: T.WorkflowEventInput): Promise<T.WorkflowDomainEvent>

/**
 * Read the Workflow origin of a domain command without exposing its input.
 * @param key - Domain retry identity, equal to the admitted Workflow command identity when Workflow initiated it.
 * @returns the originating attempt, capability and optional plan; null means no Workflow attempt owns the identity.
 */
commandOrigin( key: T.WorkflowCommandKey, ): Promise<Pick<T.WorkflowCommandAttempt, 'id' | 'commandId' | 'planId'> | null>

/**
 * Search a registered business resource kind for explicit association.
 * @param kind - Qualified resource kind from the current catalog.
 * @param text - User search text; empty text selects the first matching page.
 * @param offset - Nonnegative page offset returned by the previous result.
 * @returns a bounded page; provider failures do not become empty search results.
 */
@Remote searchResources(kind: T.WorkflowResourceKindId, text: string, offset: number): Promise<T.WorkflowResourcePage>

/**
 * Resolve the name of a selected resource without changing its association.
 * @param owner - Exact namespace, kind and record identity.
 * @returns its current name or null after removal; unavailable providers remain failures.
 */
@Remote resolveResource(owner: T.WorkflowResourceOwner): Promise<T.WorkflowResourceOption | null>

/**
 * Execute an ordinary business command without granting plan or workspace authority.
 * @param request - Ordinary command without plan or confirmation authority.
 * @returns its durable receipt or no-write/unknown decision.
 */
runCommand( request: Pick<T.WorkflowCommandRequest, 'commandId' | 'input' | 'idempotencyKey'>, ): Promise<T.WorkflowCommandResult>

/**
 * Read capability metadata for validation and presentation.
 * @returns current code-owned metadata; execution functions are excluded.
 */
@Remote catalog(): T.WorkflowCatalogSnapshot

/**
 * Read a detached, committed view.
 * @returns a consistent committed view, including visible delivery and recovery failures.
 */
@Remote snapshot(): Promise<T.WorkflowSnapshot>

/**
 * Read admitted business facts without consuming another subscriber's deliveries.
 * @param request - Exclusive committed cursor and a page size from one through the configured batch size.
 * @returns Ordered events, the last returned cursor and the current high-water mark.
 */
@Remote committedEvents(request: { after?: T.WorkflowEventCursor; limit: number }): Promise<T.WorkflowEventPage>

/**
 * Observe committed workflow changes until the subscriber or service stops.
 * @param signal - Subscriber lifetime.
 * @returns the initial view and subsequent committed changes until cancellation or shutdown.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<T.WorkflowSnapshot>

/**
 * Save an editable workflow draft.
 * @param input - User-authored fields; an optional stable id replays an unchanged matching draft.
 * An absent graph starts an empty editable draft.
 * @returns the saved draft or structural issues.
 */
@Remote createDefinition(input: { id?: T.WorkflowDefinitionId title: string description?: string graph?: T.WorkflowDefinitionGraph }): Promise<T.WorkflowMutationResult<T.WorkflowDefinition>>

/**
 * Update the reviewed draft while preserving published versions.
 * @param id - Draft identity.
 * @param revision - Exact reviewed draft version.
 * @param input - Changed fields; omitted fields remain unchanged.
 * @returns the optimistic draft update.
 */
@Remote saveDefinition( id: T.WorkflowDefinitionId, revision: number, input: { title?: string; description?: string; graph?: T.WorkflowDefinitionGraph }, ): Promise<T.WorkflowMutationResult<T.WorkflowDefinition>>

/**
 * Publish one executable graph version.
 * @param id - Definition to publish.
 * @param revision - Exact graph version reviewed.
 * @returns a frozen executable version, or validation issues.
 */
@Remote publishDefinition( id: T.WorkflowDefinitionId, revision: number, ): Promise<T.WorkflowMutationResult<T.WorkflowDefinitionVersion>>

/**
 * Inspect graph structure or executable semantics.
 * @param graph - Editor graph.
 * @param published - Whether executable semantics are required.
 * @returns issues before saving or publishing.
 */
@Remote validateGraph(graph: T.WorkflowDefinitionGraph, published: boolean): T.WorkflowDefinitionIssue[]

/**
 * Inspect a proposed unconditional connection without requiring a complete draft.
 * @param graph - Current authored graph.
 * @param from - Source authored key or start.
 * @param to - Destination authored key.
 * @returns a stable issue code, or null when the connection is allowed.
 */
@Remote connectionIssue( graph: T.WorkflowDefinitionGraph, from: string, to: string, ): T.WorkflowDefinitionIssue['code'] | null

/**
 * Inspect values eligible for an input binding.
 * @param graph - Current authored graph.
 * @param key - Destination node key.
 * @param path - Destination property, or empty for the complete input.
 * @returns canonical compatible predecessor paths.
 */
@Remote inputSources(graph: T.WorkflowDefinitionGraph, key: string, path: string): string[]

/**
 * Select a published workflow for future resource events.
 * @param input - Owner, selected published version policy and current association revision.
 * @returns the association update without changing existing plans; enabling requires a currently resolvable target.
 */
@Remote associate(input: T.WorkflowAssociationInput): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null>>

/**
 * Save a reviewed user association and retain its exact result after an uncertain reply.
 * @param commandId - Stable user request identity; changed values require a new reviewed request.
 * @param input - Selected resource, publication policy and reviewed association revision.
 * @returns the original result on exact retries; this operation grants no native inverse ownership.
 */
@Remote associateReviewed( commandId: T.WorkflowAssociationCommandId, input: T.WorkflowAssociationInput, ): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null>>

/**
 * Read a known user association result without applying or retrying its selection.
 * @param commandId - Original reviewed user request identity.
 * @param input - Exact original selection; a key belonging to other values is refused.
 * @returns its known result, or null before a receipt commits; changed values produce an invalid-input failure.
 */
@Remote associationReceipt( commandId: T.WorkflowAssociationCommandId, input: T.WorkflowAssociationInput, ): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null> | null>

/**
 * Atomically associate a resource for an admitted native command and retain its exact receipt.
 * @param input - Complete reviewed target, publication and prior association revision.
 * @param context - Native forward attempt with its real plan and node ownership.
 * @returns the original receipt on retries; same-value external selections grant no compensatable resource.
 */
associateOwned( input: T.WorkflowAssociationInput, context: T.WorkflowCommandContext, ): Promise<T.WorkflowCommandResult>

/**
 * Restore only the association revision owned by the original native node's receipt.
 * @param sourceKey - Exact forward command identity from the persisted node output.
 * @param context - Native inverse attempt with the same plan and node.
 * @returns a durable inverse receipt or a no-write conflict preserving independent changes.
 */
reverseAssociationOwned( sourceKey: T.WorkflowCommandKey, context: T.WorkflowCommandContext, ): Promise<T.WorkflowCommandResult>

/**
 * Save reviewed fields without executing the paired command.
 * @param id - Confirmation workspace.
 * @param revision - Exact editable version.
 * @param fields - Full reviewed draft.
 * @returns the optimistic update; uncertain submissions remain frozen.
 */
@Remote saveWorkspace( id: T.WorkflowWorkspaceId, revision: number, fields: T.WorkflowFields, ): Promise<T.WorkflowMutationResult<T.WorkflowWorkspace>>

/**
 * Execute only the command authorized by the reviewed confirmation.
 * @param id - Confirmation workspace.
 * @param revision - Reviewed version or original uncertain submission version.
 * @param input - Exact user-reviewed command input.
 * @returns the paired command's durable settlement.
 */
@Remote confirmWorkspace( id: T.WorkflowWorkspaceId, revision: number, input: T.WorkflowFields, ): Promise<T.WorkflowCommandResult>

/**
 * Apply an explicit decision to the reviewed conflict evidence.
 * @param input - Conflict version and explicit user decision; omitted expectedRevision uses the ticket's displayed current revision.
 * @returns the applied decision or refreshed conflict evidence.
 */
@Remote resolveConflict(input: { ticketId: T.WorkflowTicketId revision: number action: T.ConflictAction expectedRevision?: string }): Promise<T.WorkflowCommandResult>

/**
 * List executions affected by undoing a business resource.
 * @param owner - Resource whose source action is being undone.
 * @returns plan revisions and applied effects requiring a user decision.
 */
@Remote rollbackPreview(owner: T.WorkflowResourceOwner): Promise<{ needsConfirm: boolean plans: { id: T.WorkflowPlanId; revision: number; status: T.WorkflowPlanStatus; appliedCommands: number }[] }>

/**
 * Compensate committed writes after explicit user confirmation.
 * @param id - Execution selected for compensation.
 * @param revision - Exact reviewed plan version.
 * @param confirmed - Explicit user decision.
 * @returns reverse-topological compensation or a visible conflict, preserving exact inverse identities.
 */
@Remote rollback(id: T.WorkflowPlanId, revision: number, confirmed: boolean): Promise<T.WorkflowCommandResult>

/**
 * Keep workflow effects while detaching their triggering resource.
 * @param id - Execution selected for detachment.
 * @param revision - Exact reviewed plan version.
 * @returns source detachment while retaining effects; a completed detachment replays for earlier reviewed revisions.
 */
@Remote detachSource(id: T.WorkflowPlanId, revision: number): Promise<T.WorkflowCommandResult>

/** Resume admitted work using its original command and event identities. */
@Remote recover(): Promise<void>

/**
 * Admit another bounded attempt for a failed event delivery.
 * @param eventId - Failed delivery explicitly selected by the user.
 * @returns whether another bounded recovery was admitted.
 */
@Remote retryDelivery(eventId: T.WorkflowEventId): Promise<boolean>
```

Source: [`packages/true-north/true-north-workflow/src/index.ts`](../../packages/true-north/true-north-workflow/src/index.ts)
<!-- END GENERATED cordis-surface -->
