/** Durable personal-affairs automation and CodeNote project request records. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CodeNoteProjectId, CodeNoteOperationId } from '@deepseek-ai/dsh-true-north-codenote/types'
import type { WorkflowDefinitionId, WorkflowPlanId } from '@deepseek-ai/dsh-true-north-workflow/types'

export type { CodeNoteProjectId, WorkflowDefinitionId }

/** Automation rule identity, retained across published revisions. */
export type AutomationRuleId = Branded<'AutomationRuleId'>
/** One logical operation, independent of Agent turns and external runs. */
export type AutomationOperationId = Branded<'AutomationOperationId'>
/** Source-qualified event identity. */
export type AutomationEventId = Branded<'AutomationEventId'>
/** Exact-input user request identity. */
export type AutomationRequestId = Branded<'AutomationRequestId'>
/** A versioned business question. */
export type AutomationQuestionId = Branded<'AutomationQuestionId'>
/** Human-configured connection alias. */
export type AutomationConnectionId = Branded<'AutomationConnectionId'>
/** JSON fields whose interpretation belongs to the selected rule. */
export type AutomationFields = Record<string, JsonValue>

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Programmatic personal-affairs input whose operation and rule are durably admitted. */
    automation: { kind: 'automation'; operationId: AutomationOperationId; ruleId: AutomationRuleId; attempt: number; form: 'notice'; summary: string }
  }
}

/** A trusted rule selects its executor; event payloads cannot replace it. */
export type AutomationAction =
  | { kind: 'workflow'; definitionId: WorkflowDefinitionId; definitionVersion: number }
  | { kind: 'assistant'; instructions: string; preset: string }
  | { kind: 'project'; connectionId: AutomationConnectionId; projectId: CodeNoteProjectId; instructions: string }
/** Human-authored rule values. Saving does not grant confirmation authority. */
export interface AutomationRuleInput {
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
/** Immutable revision copied into every admitted operation. */
export interface AutomationRule extends AutomationRuleInput {
  revision: number
  createdAt: string
  updatedAt: string
  activatedAfter: number
}
/** Authenticated source input; ancestry is assigned by the service. */
export interface AutomationEventInput {
  source: string
  id: string
  type: string
  matterKey: string
  payload: AutomationFields
}
/** Persisted event with service-owned ancestry and admission sequence. */
export interface AutomationEvent extends AutomationEventInput {
  eventId: AutomationEventId
  sequence: number
  receivedAt: string
  depth: number
  parentId: AutomationOperationId | null
  rootId: AutomationOperationId | null
  allowedRuleIds: AutomationRuleId[] | null
}
/** Business state is independent of local or CodeNote execution progress. */
export type AutomationStatus = 'pending' | 'running' | 'waiting_answer' | 'waiting_recheck' | 'waiting_external' | 'blocked' | 'result_unknown' | 'cancel_pending' | 'cancelled' | 'completed' | 'failed'
/** Stable local or external execution association. */
export type AutomationExecution = {
  reference: string
  link?: string | undefined
} & (
  | { kind: 'assistant'; sessionId?: SessionId | undefined; messageId?: MessageId | undefined; externalId?: never }
  | { kind: 'workflow'; externalId?: WorkflowPlanId | undefined; sessionId?: never; messageId?: never }
  | { kind: 'codenote'; externalId?: CodeNoteOperationId | undefined; sessionId?: never; messageId?: never }
)
/** Logical work retains its frozen rule and every triggering event. */
export interface AutomationOperation {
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
/** Business question owned by automation, never a T3 permission request. */
export interface AutomationQuestion {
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
/** Retained review appointment; firing preserves the operation's ancestry. */
export interface AutomationRecheck {
  id: string
  operationId: AutomationOperationId
  key: string
  at: string
  reason: string
  status: 'pending' | 'fired' | 'cancelled'
}
/** Connection metadata contains credential references, never secret values. */
export interface AutomationConnection {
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
/** A lifecycle-owned connection check cannot submit project work or send a notification. */
export type AutomationConnectionProbe = (
  connection: AutomationConnection, signal: AbortSignal,
) => Promise<{ available: boolean; problem: string | null }>
/** Complete result submitted by the current operation's assistant. */
export interface AutomationResult {
  outcome: 'done' | 'nothing' | 'failed'
  summary: string
  output: AutomationFields
  questions: { key: string; prompt: string; choices: string[] }[]
  notices: { key: string; title: string; body: string }[]
  rechecks: { key: string; at: string; reason: string }[]
  events: { id: string; type: string; matterKey: string; payload: AutomationFields }[]
}
/** Bounded native-page snapshot; older records are available through operation reads. */
export interface AutomationSnapshot {
  rules: AutomationRule[]
  events: AutomationEvent[]
  operations: AutomationOperation[]
  questions: AutomationQuestion[]
  rechecks: AutomationRecheck[]
  connections: AutomationConnection[]
  problem: string | null
}
/** Execution providers return after durable admission, never after a model run. */
export interface AutomationExecutor {
  submit(operation: AutomationOperation, signal: AbortSignal): Promise<AutomationExecution>
  observe(operation: AutomationOperation, signal: AbortSignal): Promise<
    | { status: 'pending'; reason?: string }
    | { status: 'completed'; output: AutomationFields; summary: string }
    | { status: 'failed' | 'unknown' | 'cancelled'; reason: string }
  >
  cancel?(operation: AutomationOperation, signal: AbortSignal): Promise<void>
}
