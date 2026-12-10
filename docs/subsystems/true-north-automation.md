# Business automation

English | [中文](true-north-automation.zh.md)

Personal affairs run in True North. Project requests go to CodeNote, which delegates coding to T3. These types describe durable rules, operations, questions and delivery receipts; package references own setup and recovery.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `AutomationRuleId`

```ts type-equiv
/** Automation rule identity, retained across published revisions. */
type AutomationRuleId = Branded<'AutomationRuleId'>
```

### `AutomationOperationId`

```ts type-equiv
/** One logical operation, independent of Agent turns and external runs. */
type AutomationOperationId = Branded<'AutomationOperationId'>
```

### `AutomationEventId`

```ts type-equiv
/** Source-qualified event identity. */
type AutomationEventId = Branded<'AutomationEventId'>
```

### `AutomationRequestId`

```ts type-equiv
/** Exact-input user request identity. */
type AutomationRequestId = Branded<'AutomationRequestId'>
```

### `AutomationQuestionId`

```ts type-equiv
/** A versioned business question. */
type AutomationQuestionId = Branded<'AutomationQuestionId'>
```

### `AutomationConnectionId`

```ts type-equiv
/** Human-configured connection alias. */
type AutomationConnectionId = Branded<'AutomationConnectionId'>
```

### `AutomationFields`

```ts type-equiv
/** JSON fields whose interpretation belongs to the selected rule. */
type AutomationFields = Record<string, JsonValue>
```

### `AutomationAction`

```ts type-equiv
/** A trusted rule selects its executor; event payloads cannot replace it. */
type AutomationAction =
  | { kind: 'workflow'; definitionId: WorkflowDefinitionId; definitionVersion: number }
  | { kind: 'assistant'; instructions: string; preset: string }
  | { kind: 'project'; connectionId: AutomationConnectionId; projectId: CodeNoteProjectId; instructions: string }
```

### `AutomationRuleInput`

```ts type-equiv
/** Human-authored rule values. Saving does not grant confirmation authority. */
interface AutomationRuleInput {
  id: AutomationRuleId
  title: string
  enabled: boolean
  source: string
  eventTypes: string[]
  action: AutomationAction
  outputSchema: AutomationFields
  derivedEventTypes: string[]
  childRuleIds: AutomationRuleId[]
  notificationConnectionIds: AutomationConnectionId[]
}
```

### `AutomationRule`

```ts type-equiv
/** Immutable revision copied into every admitted operation. */
interface AutomationRule extends AutomationRuleInput {
  revision: number
  createdAt: string
  updatedAt: string
  activatedAfter: number
}
```

### `AutomationEventInput`

```ts type-equiv
/** Authenticated source input; ancestry is assigned by the service. */
interface AutomationEventInput {
  source: string
  id: string
  type: string
  matterKey: string
  payload: AutomationFields
}
```

### `AutomationEvent`

```ts type-equiv
/** Persisted event with service-owned ancestry and admission sequence. */
interface AutomationEvent extends AutomationEventInput {
  eventId: AutomationEventId
  sequence: number
  receivedAt: string
  depth: number
  parentId: AutomationOperationId | null
  rootId: AutomationOperationId | null
  allowedRuleIds: AutomationRuleId[] | null
}
```

### `AutomationStatus`

```ts type-equiv
/** Business state is independent of local or CodeNote execution progress. */
type AutomationStatus = 'pending' | 'running' | 'waiting_answer' | 'waiting_recheck' | 'waiting_external' | 'blocked' | 'result_unknown' | 'cancel_pending' | 'cancelled' | 'completed' | 'failed'
```

### `AutomationExecution`

```ts type-equiv
/** Stable local or external execution association. */
type AutomationExecution = {
  reference: string
  link?: string | undefined
} & (
  | { kind: 'assistant'; sessionId?: SessionId | undefined; messageId?: MessageId | undefined; externalId?: never }
  | { kind: 'workflow'; externalId?: WorkflowPlanId | undefined; sessionId?: never; messageId?: never }
  | { kind: 'codenote'; externalId?: CodeNoteOperationId | undefined; sessionId?: never; messageId?: never }
)
```

### `AutomationOperation`

```ts type-equiv
/** Logical work retains its frozen rule and every triggering event. */
interface AutomationOperation {
  id: AutomationOperationId
  ruleId: AutomationRuleId
  rule: AutomationRule
  title: string
  matterKey: string
  eventIds: AutomationEventId[]
  input: AutomationFields
  status: AutomationStatus
  executionStatus: string
  parentId: AutomationOperationId | null
  rootId: AutomationOperationId
  depth: number
  allowedRuleIds: AutomationRuleId[]
  createdAt: string
  updatedAt: string
  waitingReason: string | null
  problem: string | null
  execution: AutomationExecution | null
  output: AutomationFields | null
  summary: string | null
  attempt: number
  nextCheckAt: string | null
}
```

### `AutomationQuestion`

```ts type-equiv
/** Business question owned by automation, never a T3 permission request. */
interface AutomationQuestion {
  id: AutomationQuestionId
  operationId: AutomationOperationId
  key: string
  revision: number
  prompt: string
  choices: string[]
  status: 'open' | 'answered' | 'closed'
  answer: string | null
  createdAt: string
}
```

### `AutomationRecheck`

```ts type-equiv
/** Retained review appointment; firing preserves the operation's ancestry. */
interface AutomationRecheck {
  id: string
  operationId: AutomationOperationId
  key: string
  at: string
  reason: string
  status: 'pending' | 'fired' | 'cancelled'
}
```

### `AutomationConnection`

```ts type-equiv
/** Connection metadata contains credential references, never secret values. */
interface AutomationConnection {
  id: AutomationConnectionId
  kind: 'codenote' | 'notification'
  name: string
  enabled: boolean
  provider: 'codenote' | 'desktop' | 'feishu' | 'dingtalk' | 'wecom' | 'slack' | 'discord'
  endpoint: string
  credentialRef: string
  destination: string
  status: 'disabled' | 'unchecked' | 'available' | 'unavailable'
  problem: string | null
}
```

### `AutomationConnectionProbe`

```ts type-equiv
/** A lifecycle-owned connection check cannot submit project work or send a notification. */
type AutomationConnectionProbe = (
  connection: AutomationConnection, signal: AbortSignal,
) => Promise<{ available: boolean; problem: string | null }>
```

### `AutomationResult`

```ts type-equiv
/** Complete result submitted by the current operation's assistant. */
interface AutomationResult {
  outcome: 'done' | 'nothing' | 'failed'
  summary: string
  output: AutomationFields
  questions: { key: string; prompt: string; choices: string[] }[]
  notices: { key: string; title: string; body: string }[]
  rechecks: { key: string; at: string; reason: string }[]
  events: { id: string; type: string; matterKey: string; payload: AutomationFields }[]
}
```

### `AutomationSnapshot`

```ts type-equiv
/** Bounded native-page snapshot; older records are available through operation reads. */
interface AutomationSnapshot {
  rules: AutomationRule[]
  events: AutomationEvent[]
  operations: AutomationOperation[]
  questions: AutomationQuestion[]
  rechecks: AutomationRecheck[]
  connections: AutomationConnection[]
  problem: string | null
}
```

### `AutomationExecutor`

```ts type-equiv
/** Execution providers return after durable admission, never after a model run. */
interface AutomationExecutor {
  submit(operation: AutomationOperation, signal: AbortSignal): Promise<AutomationExecution>
  observe(operation: AutomationOperation, signal: AbortSignal): Promise<
    | { status: 'pending'; reason?: string }
    | { status: 'completed'; output: AutomationFields; summary: string }
    | { status: 'failed' | 'unknown' | 'cancelled'; reason: string }
  >
  cancel?(operation: AutomationOperation, signal: AbortSignal): Promise<void>
}
```

### `CodeNoteRequestId`

```ts type-equiv
/** Stable caller-owned identity for one immutable request. */
type CodeNoteRequestId = Branded<'CodeNoteRequestId'>
```

### `CodeNoteProjectId`

```ts type-equiv
/** CodeNote-owned persistent project identity. */
type CodeNoteProjectId = Branded<'CodeNoteProjectId'>
```

### `CodeNoteOperationId`

```ts type-equiv
/** CodeNote-owned persistent project operation. */
type CodeNoteOperationId = Branded<'CodeNoteOperationId'>
```

### `CodeNoteCursor`

```ts type-equiv
/** CodeNote-owned durable change-stream position. */
type CodeNoteCursor = Branded<'CodeNoteCursor'>
```

### `CodeNoteJson`

```ts type-equiv
/** JSON result retained by the business operation, excluding a complete Agent transcript. */
type CodeNoteJson = null | boolean | number | string | CodeNoteJson[] | { [key: string]: CodeNoteJson }
```

### `CodeNoteCapabilities`

```ts type-equiv
/** Local client requirements for the versioned CodeNote project protocol. */
interface CodeNoteCapabilities {
  protocolVersion: number | null
  durableRequestIds: boolean
  durableCursor: boolean
  ready: boolean
  blockedReason: string | null
}
```

### `CodeNoteProjectTask`

```ts type-equiv
/** Input mapped by an installed adapter to the officially published protocol. */
interface CodeNoteProjectTask {
  requestId: CodeNoteRequestId
  projectId: CodeNoteProjectId
  kind: 'implementation' | 'review' | 'delivery'
  task: string
}
```

### `CodeNoteOperation`

```ts type-equiv
/** Project progress is distinct from an individual external Agent turn. */
interface CodeNoteOperation {
  id: CodeNoteOperationId
  status: 'accepted' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'unknown'
  summary: string
  link: string | null
  result: CodeNoteJson
}
```

### `CodeNoteChange`

```ts type-equiv
/** One durable cursor advance delivered by CodeNote. */
interface CodeNoteChange {
  cursor: CodeNoteCursor
  operation: CodeNoteOperation
}
```

### `CodeNoteCancelRequest`

```ts type-equiv
/** Cancellation stops subsequent progress; interruption is an explicit separate choice. */
interface CodeNoteCancelRequest {
  id: CodeNoteOperationId
  requestId: CodeNoteRequestId
  cancelExecution: boolean
}
```

### `CodeNoteProbe`

```ts type-equiv
/** Metadata from the existing local MCP endpoint; never includes its bearer token. */
interface CodeNoteProbe {
  status: 'unconfigured' | 'unavailable' | 'connected'
  serverName: string | null
  serverVersion: string | null
  tools: string[]
  protocolReady: boolean
}
```

### `CodeNoteAdapter`

```ts type-equiv
/**
 * An official protocol adapter owns wire validation and authentication. Methods must settle after signal abortion.
 * Request acceptance must survive transport sessions, and changes must resume from a persisted cursor.
 */
interface CodeNoteAdapter {
  /** @param signal - Client lifetime and request deadline. @returns published protocol guarantees. */
  capabilities(signal: AbortSignal): Promise<CodeNoteCapabilities>
  /** @param input - Immutable caller request. @param signal - Request lifetime. @returns persistently accepted operation. */
  submitProjectTask(input: CodeNoteProjectTask, signal: AbortSignal): Promise<CodeNoteOperation>
  /** @param id - Persistent operation. @param signal - Request lifetime. @returns current authoritative progress. */
  getOperation(id: CodeNoteOperationId, signal: AbortSignal): Promise<CodeNoteOperation>
  /**
   * Resume the official operation change feed.
   * @param cursor - Last committed cursor, or null for the initial snapshot.
   * @param signal - Subscription lifetime.
   * @returns durable advances.
   */
  watchOperations(cursor: CodeNoteCursor | null, signal: AbortSignal): AsyncIterable<CodeNoteChange>
  /** @param input - Immutable cancellation intent. @param signal - Request lifetime. @returns authoritative progress after acceptance. */
  cancelOperation(input: CodeNoteCancelRequest, signal: AbortSignal): Promise<CodeNoteOperation>
}
```

### `DeliveryId`

```ts type-equiv
/** Identity of a durable delivery receipt. */
type DeliveryId = Branded<'TrueNorthDeliveryId'>
```

### `DeliveryRequestId`

```ts type-equiv
/** Immutable caller request identity, distinct from the message subject. */
type DeliveryRequestId = Branded<'TrueNorthDeliveryRequestId'>
```

### `DeliveryProviderKind`

```ts type-equiv
/** Native and HTTP transports supported by the notification delivery service. */
type DeliveryProviderKind = 'desktop' | 'feishu' | 'dingtalk' | 'wecom' | 'slack' | 'discord'
```

### `DeliveryChannel`

```ts type-equiv
/** Webhook URLs and bearer tokens are stored in credentials, never returned in a channel snapshot. */
interface DeliveryChannel {
  id: string
  provider: DeliveryProviderKind
  endpoint: string
  credentialRef: string
  destination: string
  enabled: boolean
}
```

### `DeliveryInput`

```ts type-equiv
/** A source supplies only the summary and links allowed for this destination. */
interface DeliveryInput {
  requestId: DeliveryRequestId
  channelId: string
  subjectKey: string
  title: string
  body: string
  url?: string | undefined
  problemId?: string | undefined
  problemVersion?: number | undefined
  target?: string | null | undefined
  replyUrl?: string | undefined
}
```

### `DeliveryStatus`

```ts type-equiv
/** Unknown outcomes require reconciliation before another send is admitted. */
type DeliveryStatus = 'pending' | 'sending' | 'sent' | 'retry' | 'failed' | 'unknown' | 'blocked'
```

### `DeliveryRecord`

```ts type-equiv
/** Durable state for one immutable source request. */
interface DeliveryRecord {
  id: DeliveryId
  input: DeliveryInput
  status: DeliveryStatus
  attempt: number
  nextAttemptAt: string | null
  messageId: string | null
  reason: string | null
  createdAt: string
  updatedAt: string
}
```

### `DeliveryOutcome`

```ts type-equiv
/** A provider distinguishes confirmed rejection from an unknown send outcome. */
type DeliveryOutcome =
  | { status: 'sent'; messageId?: string }
  | { status: 'retry'; reason: string; retryAfterMs?: number }
  | { status: 'failed' | 'unknown'; reason: string }
```

### `DeliveryProvider`

```ts type-equiv
/** A registered native provider owns its process and UI dependencies until pending requests settle. */
interface DeliveryProvider {
  /**
   * Send one authorized summary to its frozen destination.
   * @param input - Authorized summary and links.
   * @param channel - Non-secret destination configuration.
   * @param signal - Delivery lifetime.
   * @returns confirmed or unknown transport result.
   */
  send(input: DeliveryInput, channel: DeliveryChannel, signal: AbortSignal): Promise<DeliveryOutcome>
  /**
   * Update an identified message when the destination supports it.
   * @param messageId - Previously confirmed remote message.
   * @param input - Replacement summary.
   * @param channel - Destination configuration.
   * @param signal - Delivery lifetime.
   * @returns update outcome.
   */
  update?(
    messageId: string,
    input: DeliveryInput,
    channel: DeliveryChannel,
    signal: AbortSignal,
  ): Promise<DeliveryOutcome>
}
```

### `DeliverySnapshot`

```ts type-equiv
/** Bounded current history plus destination metadata for native UI consumers. */
interface DeliverySnapshot {
  items: DeliveryRecord[]
  channels: DeliveryChannel[]
}
```

### `DeliveryPage`

```ts type-equiv
/** Operation-scoped history with an opaque continuation independent of the global recent history. */
interface DeliveryPage {
  items: DeliveryRecord[]
  nextCursor: string | null
  unknownCount: number
}
```

### `DeliveryReconciliation`

```ts type-equiv
/** Evidence applies only to the exact unknown attempt the human reviewed. */
interface DeliveryReconciliation {
  id: DeliveryId
  expectedAttempt: number
  expectedUpdatedAt: string
  outcome: 'sent' | 'not-sent'
  evidence: string
  messageId: string | null
}
```

### `AutomationInputAttempt`

```ts type-equiv
/** Identified automation input admitted to the durable Session log. */
interface AutomationInputAttempt {
  /** Exact input recorded by the native assistant. */
  readonly messageId: MessageId
  /** Logical operation that admitted the input. */
  readonly operationId: AutomationOperationId
  /** Frozen execution attempt that owns this input. */
  readonly attempt: number
}
```

### `AutomationInputState`

```ts type-equiv
/** Constant-size Host facts used for input recovery and current-turn result authority. */
interface AutomationInputState {
  /** Latest durable automation input, retained after its turn ends for recovery. */
  readonly lastAutomationInput: AutomationInputAttempt | null
  /** Input authorizing the open turn until other user input is admitted. */
  readonly activeAttempt: AutomationInputAttempt | null
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthautomation--truenorthautomation"></a>

### `ctx.trueNorthAutomation` — `TrueNorthAutomation`

All external calls happen after committed admission and outside the SQLite writer.

```ts cordis-catalog
/**
 * Check whether the latest identified automation input reached durable Session admission.
 * @param session - Prepared execution Session.
 * @param messageId - Reserved input identity from the current execution reference.
 * @returns Whether this exact automation input was admitted.
 */
inputAdmitted(session: Session, messageId: MessageId): boolean

/**
 * Read the automation input authorizing the current turn, excluding later steering or wakes.
 * @param session - Prepared execution Session.
 * @returns The current admitted attempt, or null outside its unsteered turn.
 */
activeAttemptOf(session: Session): AutomationInputAttempt | null

/**
 * Read native-page history while retaining every unfinished record.
 * @returns bounded committed records for native automation pages.
 */
@Remote snapshot(): Promise<T.AutomationSnapshot>

/**
 * Read all source-owned notification candidates independently of native page retention.
 * @returns Committed operations, questions and destinations for recoverable delivery.
 */
notificationStates(): Promise<Pick<T.AutomationSnapshot, 'operations' | 'questions' | 'connections'>>

/**
 * Observe committed native-page state until cancellation.
 * @param signal - Client observation lifetime.
 * @returns initial and subsequent committed snapshots.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<T.AutomationSnapshot>

/**
 * Read one retained logical operation.
 * @param id - Exact operation identity.
 * @returns the retained record or absence.
 */
@Remote operation(id: T.AutomationOperationId): Promise<T.AutomationOperation | null>

/**
 * Read one revision-bound business question.
 * @param id - Exact business question.
 * @returns Its committed revision or absence.
 */
question(id: T.AutomationQuestionId): Promise<T.AutomationQuestion | null>

/**
 * Register a question-scoped link provider until its admitted calls drain.
 * @param callback - Lifecycle-owned question-scoped reply-link generator.
 * @returns Registration disposer.
 */
registerReplyLink(callback: (question: T.AutomationQuestion) => Promise<string>): () => Promise<void>

/**
 * Create a reply link only for the current open question revision.
 * @param question - Committed question selected for notification.
 * @returns An authorized link, or null without an open matching question or provider.
 */
async replyLink(question: T.AutomationQuestion): Promise<string | null>

/**
 * Register a durable source head reader until admitted reads drain.
 * @param source - Durable event source.
 * @param head - Current committed source cursor.
 * @returns Registration disposer.
 */
registerSourceCursor(source: string, head: () => Promise<string>): () => Promise<void>

/**
 * Publish a human-authored rule revision for future admissions.
 * @param request - Human-authored rule and stable save identity.
 * @returns the new frozen revision or exact replay.
 */
@Remote async saveRule(request: { requestId: T.AutomationRequestId; rule: T.AutomationRuleInput }): Promise<T.AutomationRule>

/**
 * Change future admission while retaining frozen operations.
 * @param request - Exact enable or pause request.
 * @returns a new rule revision, preserving admitted operations.
 */
@Remote async setRuleEnabled(request: { requestId: T.AutomationRequestId; id: T.AutomationRuleId; enabled: boolean }): Promise<T.AutomationRule>

/**
 * Remove a rule without deleting its execution history.
 * @param request - Stable removal identity.
 * @returns acknowledgment; frozen operations and history remain readable.
 */
@Remote removeRule(request: { requestId: T.AutomationRequestId; id: T.AutomationRuleId }): Promise<{ removed: boolean }>

/**
 * Durably admit authenticated events and matching logical work.
 * @param input - Authenticated, normalized event.
 * @returns durable event and any admitted logical operations.
 */
ingest(input: T.AutomationEventInput): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }>

/**
 * Admit a committed source fact after each rule revision activation position.
 * @param input - Committed domain fact.
 * @param cursor - Source-owned admission position.
 * @param parentId - Known causal operation.
 * @returns Exact event admission with service-owned ancestry.
 */
ingestCommitted( input: T.AutomationEventInput, cursor: string, parentId?: T.AutomationOperationId, ): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }>

/**
 * Admit a derived fact within its causal operation grants.
 * @param input - Authenticated derived business fact.
 * @param parentOperationId - Durable causal operation.
 * @returns Admission confined to the parent's frozen grants and ancestry.
 */
ingestFromOperation( input: T.AutomationEventInput, parentOperationId: T.AutomationOperationId, ): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }>

/**
 * Start an authorized rule, inheriting any current automation initiator.
 * @param request - Explicit run of an existing authorized rule.
 * @returns the single committed operation.
 */
@Remote async start(request: { requestId: T.AutomationRequestId ruleId: T.AutomationRuleId payload: T.AutomationFields matterKey: string }): Promise<T.AutomationOperation>

/**
 * Admit a child selected by a host-owned causal operation, confined to its frozen grants.
 * @param request - Exact child-rule request; callers cannot choose an execution target through payload.
 * @param parentOperationId - Existing parent identity supplied by the host adapter.
 * @returns One child operation retaining the parent's root and incremented depth.
 */
async startFromOperation(request: { requestId: T.AutomationRequestId ruleId: T.AutomationRuleId payload: T.AutomationFields matterKey: string }, parentOperationId: T.AutomationOperationId): Promise<T.AutomationOperation>

/**
 * Explicitly admit historical events without resetting their ancestry.
 * @param request - Explicit historical events; replay does not happen on resume.
 * @returns retained or newly admitted operations.
 */
@Remote replay(request: { requestId: T.AutomationRequestId ruleId: T.AutomationRuleId eventIds: T.AutomationEventId[] }): Promise<T.AutomationOperation[]>

/**
 * Save a version-bound business answer and release eligible continuation.
 * @param request - Version-bound business answer.
 * @returns committed logical operation, ready to continue only after all questions are answered.
 */
@Remote answer(request: { requestId: T.AutomationRequestId questionId: T.AutomationQuestionId revision: number answer: string }): Promise<T.AutomationOperation>

/**
 * Save a keyed review appointment for unfinished work.
 * @param request - Review appointment for unfinished logical work.
 * @returns the persisted appointment.
 */
@Remote recheck(request: { requestId: T.AutomationRequestId operationId: T.AutomationOperationId at: string reason: string }): Promise<T.AutomationRecheck>

/**
 * Stop future work and request interruption without undoing business changes.
 * Configuration failures without an accepted execution reference cancel immediately.
 * @param request - Explicit request to stop future work and request interruption.
 * @returns retained state; committed business changes remain.
 */
@Remote cancel(request: { requestId: T.AutomationRequestId; operationId: T.AutomationOperationId }): Promise<T.AutomationOperation>

/**
 * Save connection metadata while keeping Webhook secrets in credentials.
 * @param request - Metadata and credential references selected by a human.
 * @returns saved connection awaiting capability checks.
 */
@Remote saveConnection(request: { requestId: T.AutomationRequestId; connection: T.AutomationConnection }): Promise<T.AutomationConnection>

/**
 * Read detached connection metadata.
 * @param id - Configured alias.
 * @returns detached connection metadata.
 */
connection(id: T.AutomationConnectionId): Promise<T.AutomationConnection | null>

/**
 * Check configured capabilities without submitting project work.
 * @param id - Enabled connection to inspect without submitting a project task.
 * @returns persisted availability.
 */
@Remote async probeConnection(id: T.AutomationConnectionId): Promise<T.AutomationConnection>

/**
 * Register one lifecycle-owned connection capability reader.
 * @param callback - Capability-only probe owned by the active adapter.
 * @returns disposer.
 */
registerConnectionProbe(callback: T.AutomationConnectionProbe): () => Promise<void>

/**
 * Register durable admission and observation for one execution category.
 * @param kind - Rule action handled by this provider.
 * @param provider - Lifecycle-owned execution adapter.
 * @returns disposer that drains admitted calls.
 */
registerExecutor(kind: T.AutomationAction['kind'], provider: T.AutomationExecutor): () => Promise<void>

/**
 * Observe committed changes without acquiring mutation authority.
 * @param listener - Post-commit wakeup with no business authority.
 * @returns disposer.
 */
onChanged(listener: () => void): () => void

/**
 * Atomically accept a structured result from its current assistant attempt.
 * @param id - Current logical operation.
 * @param sessionId - Executing assistant Session.
 * @param attempt - Frozen attempt.
 * @param input - Complete structured result.
 * @returns exact durable result receipt.
 */
async submitResult( id: T.AutomationOperationId, sessionId: SessionId, attempt: number, input: T.AutomationResult, ): Promise<T.AutomationOperation>

/**
 * Find unfinished work associated with an internal assistant.
 * @param sessionId - Current assistant.
 * @returns its unfinished logical operation when present.
 */
currentForSession(sessionId: SessionId): Promise<T.AutomationOperation | null>

/**
 * Read recorded business questions for assistant continuation.
 * @param id - Current operation.
 * @returns retained business questions for assistant continuation.
 */
questionsFor(id: T.AutomationOperationId): Promise<T.AutomationQuestion[]>

/**
 * Read every triggering payload retained by a coalesced operation.
 * @param id - Logical operation whose input was coalesced before admission.
 * @returns Every retained triggering event in admission order.
 */
eventsFor(id: T.AutomationOperationId): Promise<T.AutomationEvent[]>

/**
 * Retain local execution identities before waking the assistant.
 * @param id - Current operation.
 * @param execution - Reserved local identities saved before waking the assistant.
 */
reserveExecution(id: T.AutomationOperationId, execution: T.AutomationExecution): Promise<void>

/**
 * Read one retained consumer checkpoint.
 * @param key - Workflow consumer checkpoint.
 * @returns last committed cursor.
 */
checkpoint(key: string): Promise<string | null>

/**
 * Advance a consumer cursor after durable event admission.
 * @param key - Workflow consumer checkpoint.
 * @param cursor - Last durably admitted feed cursor.
 */
saveCheckpoint(key: string, cursor: string): Promise<void>

/**
 * Read retained notification requests for downstream admission.
 * @returns pending persisted notices; adapters acknowledge only after downstream durable acceptance.
 */
pendingNotices(): Promise<{ id: string; value: string }[]>

/**
 * Record successful durable downstream notification admission.
 * @param id - Notice accepted by every selected destination.
 */
acknowledgeNotice(id: string): Promise<void>
```

Types: [MessageId](llm-streaming.md) · [Session](session.md) · [SessionId](core.md)

Source: [`packages/true-north/true-north-automation/src/index.ts`](../../packages/true-north/true-north-automation/src/index.ts)

<a id="ctxtruenorthcodenote--truenorthcodenote"></a>

### `ctx.trueNorthCodeNote` — `TrueNorthCodeNote`

No built-in adapter invents CodeNote's unpublished project-operation wire protocol.

```ts cordis-catalog
/**
 * Attach the adapter for a published protocol without exposing CodeNote tools to the model.
 * @param adapter - Provider with durable acceptance and durable cursor semantics.
 * @param connectionId - User-configured connection alias; aliases never share an adapter implicitly.
 * @returns disposer aborting and draining this adapter's calls and streams before its dependencies are released.
 */
registerAdapter(adapter: C.CodeNoteAdapter, connectionId: string = 'default'): () => Promise<void>

/**
 * Read the selected connection's project-operation protocol guarantees.
 * @param connectionId - User-configured connection alias.
 * @returns installed guarantees, or a visible reason project submission is disabled.
 */
@Remote async capabilities(connectionId: string): Promise<C.CodeNoteCapabilities>

/**
 * Discover and list existing local MCP tools without invoking a project or Space tool.
 * @param descriptorPath - Explicitly selected descriptor path; null selects the configured path.
 * @returns token-free transport metadata; a live endpoint alone never authorizes project submission.
 */
@Remote probeTools(descriptorPath: string | null): Promise<C.CodeNoteProbe>

/**
 * Submit project work to its exclusive CodeNote owner.
 * @param input - Original immutable request.
 * @param connectionId - User-configured connection alias.
 * @returns a durably accepted CodeNote operation; never submits directly to T3.
 */
submitProjectTask(input: C.CodeNoteProjectTask, connectionId: string = 'default'): Promise<C.CodeNoteOperation>

/**
 * Read authoritative project progress.
 * @param id - CodeNote operation identity.
 * @param connectionId - User-configured connection alias.
 * @returns current project progress.
 */
getOperation(id: C.CodeNoteOperationId, connectionId: string = 'default'): Promise<C.CodeNoteOperation>

/**
 * Request cancellation with an explicit execution-interruption choice.
 * @param input - Cancellation scope and immutable request identity.
 * @param connectionId - User-configured connection alias.
 * @returns durable cancellation acceptance.
 */
cancelOperation(input: C.CodeNoteCancelRequest, connectionId: string = 'default'): Promise<C.CodeNoteOperation>

/**
 * Resume observation from the caller's committed position.
 * @param cursor - Last durably committed cursor.
 * @param signal - Subscription lifetime; abortion does not cancel the operation.
 * @param connectionId - User-configured connection alias.
 * @returns authoritative project changes.
 */
async *watchOperations( cursor: C.CodeNoteCursor | null, signal: AbortSignal, connectionId: string = 'default', ): AsyncIterable<C.CodeNoteChange>
```

Source: [`packages/true-north/true-north-codenote/src/index.ts`](../../packages/true-north/true-north-codenote/src/index.ts)

<a id="ctxtruenorthnotificationdelivery--truenorthnotificationdelivery"></a>

### `ctx.trueNorthNotificationDelivery` — `TrueNorthNotificationDelivery`

Native providers use lifecycle registrations; HTTP delivery runs in the Host.

```ts cordis-catalog
/**
 * Register a native destination implementation such as Electron desktop notifications.
 * @param id - Provider identifier, normally `desktop`, or a channel id override.
 * @param provider - Implementation that settles after signal abortion.
 * @returns disposer withdrawing the provider; pending requests settle before its resources are released.
 */
registerProvider(id: string, provider: D.DeliveryProvider): () => Promise<void>

/**
 * Persist a user-configured destination; webhook URLs are captured into the credential store.
 * @param input - Human-authorized destination and credential reference; Feishu destinations are chat ids.
 * @returns non-secret channel metadata. Existing accepted jobs keep their original destination.
 */
@Remote configureChannel(input: D.DeliveryChannel): Promise<D.DeliveryChannel>

/**
 * Commit notification acceptance before contacting its provider.
 * @param input - Immutable source request and stable subject used for message updates.
 * @returns durable acceptance, before sending.
 */
enqueue(input: D.DeliveryInput): Promise<D.DeliveryRecord>

/**
 * Read one committed notification receipt.
 * @param id - Durable delivery identity.
 * @returns persisted receipt or null.
 */
@Remote get(id: D.DeliveryId): Promise<D.DeliveryRecord | null>

/**
 * Read current history and configured destinations without secrets.
 * @returns bounded newest delivery history and non-secret channels.
 */
@Remote snapshot(): Promise<D.DeliverySnapshot>

/**
 * Read recent delivery receipts.
 * @returns bounded newest delivery records.
 */
@Remote async list(): Promise<D.DeliveryRecord[]>

/**
 * Read one business operation's notification history, including its named notices.
 * @param operationId - Exact business operation key used as the subject or notice-key prefix.
 * @param before - Continuation returned by the previous page, or null for the newest page.
 * @param filter - All receipts or only unresolved unknown outcomes; changing filters starts with a null continuation.
 * @returns a bounded page, continuation, and the complete operation's unknown count.
 */
@Remote forOperation(operationId: string, before: string | null, filter: 'all' | 'unknown'): Promise<D.DeliveryPage>

/**
 * Observe only committed notification state.
 * @param signal - UI subscription lifetime.
 * @returns initial and committed delivery state.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<D.DeliverySnapshot>

/**
 * Admit a manual retry after a confirmed rejection or unavailable destination.
 * @param id - Confirmed rejection or disabled destination.
 * @returns durable manual retry; unknown and active sends are refused.
 */
@Remote retry(id: D.DeliveryId): Promise<D.DeliveryRecord>

/**
 * Record explicit evidence for an unknown transport outcome without sending another message.
 * @param request - Exact reviewed attempt, confirmed presence or absence, and supporting evidence.
 * @returns reconciled durable receipt; absence permits an explicit later retry.
 */
@Remote reconcileUnknown(request: D.DeliveryReconciliation): Promise<D.DeliveryRecord>

/**
 * Process due notification work with one runner per service.
 * @returns after currently due sends settle; concurrent scans share one runner.
 */
processPending(): Promise<void>
```

Source: [`packages/true-north/true-north-notification-delivery/src/index.ts`](../../packages/true-north/true-north-notification-delivery/src/index.ts)
<!-- END GENERATED cordis-surface -->
