/** Durable personal-affairs workflow graphs, capabilities and reviewed actions. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Lossless JSON fields crossing the native SDK. */
export type WorkflowFields = Record<string, JsonValue>
/** JSON Schema metadata; execution validates it before invoking a capability. */
export type JsonSchemaObject = WorkflowFields
/** Workflow draft identity. */
export type WorkflowDefinitionId = Branded<'TrueNorthWorkflowDefinitionId'>
/** Materialized execution identity. */
export type WorkflowPlanId = Branded<'TrueNorthWorkflowPlanId'>
/** Resource-to-definition association identity. */
export type WorkflowAssociationId = Branded<'TrueNorthWorkflowAssociationId'>
/** Durable event identity shared by duplicate delivery attempts. */
export type WorkflowEventId = Branded<'TrueNorthWorkflowEventId'>
/** Opaque position in the committed business-event feed. */
export type WorkflowEventCursor = Branded<'TrueNorthWorkflowEventCursor'>
/** Committed events in admission order; reading never acknowledges a domain outbox. */
export interface WorkflowEventPage {
  events: { cursor: WorkflowEventCursor; event: WorkflowDomainEvent }[]
  nextCursor: WorkflowEventCursor
  /** Latest committed event, including when the requested page is empty. */
  headCursor: WorkflowEventCursor
}
/** One persisted command execution identity. */
export type WorkflowAttemptId = Branded<'TrueNorthWorkflowAttemptId'>
/** Exact command-input retry identity. */
export type WorkflowCommandKey = Branded<'TrueNorthWorkflowCommandKey'>
/** Exact retry identity of one reviewed user association request. */
export type WorkflowAssociationCommandId = Branded<'TrueNorthWorkflowAssociationCommandId'>
/** Confirmation workspace identity within a plan. */
export type WorkflowWorkspaceId = Branded<'TrueNorthWorkflowWorkspaceId'>
/** Conflict requiring an explicit user decision. */
export type WorkflowTicketId = Branded<'TrueNorthWorkflowTicketId'>
/** Qualified capability name, such as expense.createTransaction. */
export type WorkflowContributionId = Branded<'TrueNorthWorkflowContributionId'>
/** A business resource id, interpreted by its owning namespace and kind. */
export type WorkflowOwnerResourceId = Branded<'TrueNorthWorkflowOwnerResourceId'>
/** Qualified resource-picker identity, distinct from executable capabilities. */
export type WorkflowResourceKindId = Branded<'TrueNorthWorkflowResourceKindId'>
/** One-off composition draft identity, independent of published definitions. */
export type WorkflowCompositionId = Branded<'TrueNorthWorkflowCompositionId'>
/** Durable identity of the task that admitted a scheduled run. */
export type WorkflowScheduleTaskId = Branded<'WorkflowScheduleTaskId'>
/** Stable invocation identity retained by the scheduler before dispatch. */
export type WorkflowOccurrenceId = Branded<'WorkflowOccurrenceId'>
/** Business automation operation that authorizes one published run. */
export type WorkflowAutomationOperationId = Branded<'WorkflowAutomationOperationId'>
/** Stable caller-owned admission of a published graph, independent of Schedule and Session. */
export interface WorkflowPublishedStart {
  requestId: WorkflowCommandKey
  definitionId: WorkflowDefinitionId
  definitionVersion: number
  payload: WorkflowFields
  source: { operationId: WorkflowAutomationOperationId }
}
/** Frozen published selection supplied by a scheduler. */
export interface WorkflowScheduledStart {
  taskId: WorkflowScheduleTaskId
  occurrenceId: WorkflowOccurrenceId
  scheduledAt: string
  definitionId: WorkflowDefinitionId
  definitionVersion: number
}
/** Qualified reader of externally owned confirmation workspaces. */
export type WorkflowWorkspaceSourceId = Branded<'TrueNorthWorkflowWorkspaceSourceId'>
/** Opaque reference interpreted only by the registered workspace reader. */
export type WorkflowSourceWorkspaceId = Branded<'TrueNorthWorkflowSourceWorkspaceId'>

/** Existing suggestion selected for a one-off composition. */
export interface WorkflowSourceWorkspaceRef {
  source: WorkflowWorkspaceSourceId
  id: WorkflowSourceWorkspaceId
}
/** Detached current suggestion state; the workflow does not own its confirmation executor. */
export interface WorkflowSourceWorkspace {
  title: string
  kind: string
  revision: number
  phase: 'draft' | 'committing' | 'applied' | 'dismissed'
  input: WorkflowFields
  receipt: { resource: ResourceRef; output: WorkflowFields } | null
}
/** Lifecycle-owned read of an existing suggestion; it cannot create or confirm one. */
export interface WorkflowWorkspaceSource {
  resolve: (id: WorkflowSourceWorkspaceId, signal: AbortSignal) => Promise<WorkflowSourceWorkspace | null>
}
/** One command in an ordered edge queue, with explicit fixed values and assignments. */
export interface WorkflowQueuedCommand {
  commandId: WorkflowContributionId
  input: WorkflowFields
  /** Sources address nodes.<key>.input/output/resource or previous.output/resource; targets address input. */
  bindings: WorkflowBinding[]
}
/** Existing suggestion node; its domain retains the sole confirmation action. */
export interface WorkflowCompositionNode {
  key: string
  workspace: WorkflowSourceWorkspaceRef
}
/** Ordered commands connecting two independently confirmed suggestions. */
export interface WorkflowCompositionEdge {
  key: string
  from: string
  to: string
  commands: WorkflowQueuedCommand[]
  /** Optional registered confirmation for the first queued command. */
  interactionId?: WorkflowContributionId
}
/** Editable one-off intent; creating it never authorizes a queued business write. */
export interface WorkflowCompositionInput {
  title: string
  nodes: WorkflowCompositionNode[]
  edges: WorkflowCompositionEdge[]
}
/** Durable one-off draft and the code-owned command metadata selected at its last save. */
export interface WorkflowCompositionDraft extends WorkflowCompositionInput {
  id: WorkflowCompositionId
  revision: number
  pins: WorkflowPins
  createdAt: string
  updatedAt: string
}

/** Monotonic version supplied by the business resource owner. */
export interface ResourceRef {
  uri: string
  revision: string
}
/** Owning business object or an explicit parent fallback for association lookup. */
export interface WorkflowResourceOwner {
  namespace: string
  kind: string
  id: WorkflowOwnerResourceId
}
/** Domain-owned localization keys retained as capability metadata. */
export interface WorkflowPrimitivePresentation {
  nameKey?: string
  descriptionKey?: string
  keywords?: string[]
}
/** Localized category of business resources available for association. */
export interface WorkflowResourceContribution {
  nameKey: string
  descriptionKey?: string
}
/** Domain-provided name and neutral record details; fixed names use a locale key. */
export interface WorkflowResourceRecord {
  id: WorkflowOwnerResourceId
  title: string
  titleKey?: string
  detail?: string
}
/** Detached selectable resource whose owner is supplied by its registered namespace and kind. */
export interface WorkflowResourceOption extends Omit<WorkflowResourceRecord, 'id'> {
  owner: WorkflowResourceOwner
}
/** Bounded search over one resource kind; null ends pagination. */
export interface WorkflowResourcePage {
  items: WorkflowResourceOption[]
  nextOffset: number | null
}
/** Code-owned resource reads; removal aborts and drains admitted reads. */
export interface WorkflowResourceHandler {
  search: (
    query: { text: string; offset: number; limit: number },
    signal: AbortSignal,
  ) => Promise<{ items: WorkflowResourceRecord[]; nextOffset: number | null }>
  resolve: (id: WorkflowOwnerResourceId, signal: AbortSignal) => Promise<WorkflowResourceRecord | null>
}
/** Registered read or idempotent write, with a separately registered inverse. */
export interface WorkflowCommandContribution extends WorkflowPrimitivePresentation {
  readOnly?: boolean
  idempotent?: boolean
  inputSchema: JsonSchemaObject
  outputSchema?: JsonSchemaObject
  compensate?: WorkflowContributionId
}
/** Domain event payload declaration. */
export interface WorkflowEventContribution extends WorkflowPrimitivePresentation {
  payloadSchema: JsonSchemaObject
}
/** User confirmation paired with exactly one command. */
export interface WorkflowWorkspaceContribution extends WorkflowPrimitivePresentation {
  inputSchema: JsonSchemaObject
  producesCommand: WorkflowContributionId
}
/** Durable external work whose completion supplies data, without owning business compensation. */
export interface WorkflowExternalContribution extends WorkflowPrimitivePresentation {
  inputSchema: JsonSchemaObject
  outputSchema?: JsonSchemaObject
}
/** One exact external request; retries retain the same identity and input. */
export interface WorkflowExternalContext {
  idempotencyKey: WorkflowCommandKey
  planId: WorkflowPlanId
  nodeKey: string
  signal: AbortSignal
}
/** A short read of an operation owned by its external provider. */
export type WorkflowExternalObservation =
  | { status: 'pending'; reason?: string }
  | { status: 'completed'; output: JsonValue }
  | { status: 'failed' | 'unknown'; reason: string }
  | { status: 'cancelled'; reason?: string }
/** Submission acknowledges durable admission; observation must not wait for execution to finish. */
export interface WorkflowExternalHandler {
  submit: (input: WorkflowFields, context: WorkflowExternalContext) => Promise<{ reference: string }>
  observe: (reference: string, signal: AbortSignal) => Promise<WorkflowExternalObservation>
}
/** Node kinds retained by the editor; publication rejects unsupported execution semantics. */
export type WorkflowNodeKind = 'event' | 'command' | 'interaction' | 'workspace' | 'external'
/** One user-authored graph step. */
export interface WorkflowDefinitionNode {
  key: string
  kind: WorkflowNodeKind
  contributionId: WorkflowContributionId
  config?: WorkflowFields
}
/** Unconditional dependency; conditions remain draft-only. */
export interface WorkflowDefinitionEdge {
  key: string
  from: string
  to: string
  condition?: JsonValue
}
/** Qualified source and destination field paths. */
export interface WorkflowBinding {
  from: string
  to: string
}
/** Shared graph used by publication, execution and the editor. */
export interface WorkflowDefinitionGraph {
  schemaVersion: 1
  start: { eventContributionId: WorkflowContributionId; filter?: WorkflowFields }
  nodes: WorkflowDefinitionNode[]
  edges: WorkflowDefinitionEdge[]
  bindings: WorkflowBinding[]
  rollbackPolicy: 'confirmThenCompensate'
  layout?: { positions?: Record<string, { x: number; y: number }> }
}
/** Schema and dependency errors with stable UI-owned localization codes. */
export interface WorkflowDefinitionIssue {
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
/** Current registered capability metadata used by graph validation. */
export interface WorkflowPrimitiveCatalog {
  events: Map<string, WorkflowEventContribution>
  commands: Map<string, WorkflowCommandContribution>
  interactions: Set<string>
  workspaces: Map<string, WorkflowWorkspaceContribution>
  externals?: Map<string, WorkflowExternalContribution>
}
/** Serializable capability metadata pinned into each published version and plan. */
export interface WorkflowPins {
  events: Record<string, WorkflowEventContribution>
  commands: Record<string, WorkflowCommandContribution>
  workspaces: Record<string, WorkflowWorkspaceContribution>
  externals?: Record<string, WorkflowExternalContribution>
}
/** A sealed template copied to an editable definition. */
export interface WorkflowTemplateContribution extends WorkflowPrimitivePresentation {
  graph: WorkflowDefinitionGraph
}
/** Stable event emitted with a committed command receipt. */
export interface WorkflowEmittedEvent {
  localId: string
  payload?: WorkflowFields
  source?: ResourceRef
  owners?: WorkflowResourceOwner[]
}
/** A committed result, a known no-write decision, or an explicitly unknown outcome. */
export type WorkflowCommandResult =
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
/** Immutable identities supplied to a domain command executor. */
export interface WorkflowCommandContext {
  /** First admission time, retained for deterministic domain defaults on exact retries. */
  occurredAt: string
  attemptId: WorkflowAttemptId
  idempotencyKey: WorkflowCommandKey
  planId?: WorkflowPlanId
  nodeKey?: string
  workspaceId?: WorkflowWorkspaceId
  signal: AbortSignal
}
/** Code-owned execution; metadata never supplies an executable body. */
export interface WorkflowCommandHandler {
  execute: (input: WorkflowFields, context: WorkflowCommandContext) => Promise<WorkflowCommandResult>
  readCurrent?: (uri: string) => Promise<{ resource: ResourceRef; output: JsonValue } | null>
}
/** One provider's reversible capability contribution. */
export interface WorkflowProvider {
  namespace: string
  commands?: Record<string, WorkflowCommandContribution & WorkflowCommandHandler>
  events?: Record<string, WorkflowEventContribution>
  workspaces?: Record<string, WorkflowWorkspaceContribution>
  templates?: Record<string, WorkflowTemplateContribution>
  resources?: Record<string, WorkflowResourceContribution & WorkflowResourceHandler>
  workspaceSources?: Record<string, WorkflowWorkspaceSource>
  externals?: Record<string, WorkflowExternalContribution & WorkflowExternalHandler>
}
/** Current catalog plus availability for native presentation. */
export interface WorkflowCatalogSnapshot extends WorkflowPins {
  templates: Record<string, WorkflowTemplateContribution>
  resources: Record<string, WorkflowResourceContribution>
}
/** Definition draft whose current published version remains immutable. */
export interface WorkflowDefinition {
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
/** Immutable graph and capability metadata selected at publication. */
export interface WorkflowDefinitionVersion {
  definitionId: WorkflowDefinitionId
  version: number
  graph: WorkflowDefinitionGraph
  pins: WorkflowPins
  publishedAt: string
}
/** Resource-triggered selection of the latest or a pinned published version. */
export interface WorkflowAssociation {
  id: WorkflowAssociationId
  revision: number
  owner: WorkflowResourceOwner
  definitionId: WorkflowDefinitionId
  versionPolicy: 'latest_published' | 'pinned'
  pinnedVersion: number | null
  enabled: boolean
}
/** Reviewed selection of a resource's future event-triggered workflow. */
export interface WorkflowAssociationInput {
  owner: WorkflowResourceOwner
  expectedRevision: number | null
  definitionId: WorkflowDefinitionId | null
  versionPolicy: 'latest_published' | 'pinned'
  pinnedVersion: number | null
  enabled: boolean
}
/** Authoritative execution status. */
export type WorkflowPlanStatus =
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
/** One frozen graph execution. */
export interface WorkflowPlan {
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
/** Immutable published selection or explicitly approved one-off intent. */
export type WorkflowPlanOrigin =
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
/** External confirmation is observed, never executed or compensated by this plan. */
export interface WorkflowSourceNode {
  key: string
  kind: 'source'
  workspace: WorkflowSourceWorkspaceRef
}
/** A frozen execution can wait for external receipts as well as run its own steps. */
export interface WorkflowExecutionGraph extends Omit<WorkflowDefinitionGraph, 'start' | 'nodes'> {
  /** Null for a one-off composition; no synthetic domain event is created. */
  start: WorkflowDefinitionGraph['start'] | null
  nodes: (WorkflowDefinitionNode | WorkflowSourceNode)[]
}
/** Durable state of a graph node; unknown outcomes retain its exact input. */
export interface WorkflowNodeState {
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
/** Source-read disposition; clients localize the code and retain provider details for diagnostics. */
export interface WorkflowSourceProblem {
  code: 'missing' | 'dismissed' | 'missingReceipt' | 'unavailable'
  detail?: string
}
/** Reviewed fields and the paired command identity survive app restarts. */
export interface WorkflowWorkspace {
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
/** Persisted before command execution; settled no-write outcomes allow a reviewed correction. */
export interface WorkflowCommandAttempt {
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
/** Durable event and its ordered resource-owner fallback scopes. */
export interface WorkflowDomainEvent {
  id: WorkflowEventId
  type: WorkflowContributionId
  payload: WorkflowFields
  source: ResourceRef | null
  owners: WorkflowResourceOwner[]
  occurredAt: string
  causationId: WorkflowAttemptId | null
  correlationId: WorkflowPlanId | null
}
/** Caller-supplied stable event identity; omission of time resolves once on first admission. */
export interface WorkflowEventInput {
  id: WorkflowEventId
  type: WorkflowContributionId
  payload: WorkflowFields
  source?: ResourceRef
  owners: WorkflowResourceOwner[]
  occurredAt?: string
  causationId?: WorkflowAttemptId
  correlationId?: WorkflowPlanId
}
/** Explicit conflict decisions; unsupported decisions are excluded from each ticket. */
export type ConflictAction = 'retryWithRevision' | 'skipEdge' | 'cancelPlan' | 'acceptCurrent' | 'openInteraction'
/** User-visible evidence; diagnostic fields are redacted independently of authoritative command input. */
export interface WorkflowConflictTicket {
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
/** Service-owned command dispatch; callers retain the same key and input after uncertainty. */
export interface WorkflowCommandRequest {
  commandId: WorkflowContributionId
  input: WorkflowFields
  idempotencyKey: WorkflowCommandKey
  planId?: WorkflowPlanId
  nodeKey?: string
  workspaceId?: WorkflowWorkspaceId
}
/** Optimistic user-action result without conflating missing records and transport failures. */
export type WorkflowMutationResult<T> =
  | { status: 'updated'; value: T }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'notFound' }
  | { status: 'rejected'; issues: WorkflowDefinitionIssue[] }
/** Complete committed view for the native workflow page. */
export interface WorkflowSnapshot {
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

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Invalid database configuration. */
    'business-workflow/configuration': Record<string, never>
    /** Unsupported database generation. */
    'business-workflow/schema-version': Record<string, never>
    /** Stored workflow records cannot be safely interpreted. */
    'business-workflow/history-invalid': Record<string, never>
    /** The service is draining its admitted operations. */
    'business-workflow/closed': Record<string, never>
    /** Invalid reviewed action or event payload. */
    'business-workflow/invalid-input': { issues: string[] }
    /** The owner of a resource kind is unavailable. */
    'business-workflow/resource-unavailable': { namespace: string; kind: string }
    /** A resource provider failed or returned inconsistent search data. */
    'business-workflow/resource-read': Record<string, never>
    /** A store failure requires retaining the exact command input and identity. */
    'business-workflow/storage': Record<string, never>
  }
}
