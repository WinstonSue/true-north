/** Ticket-bound, proposal-only conflict assistance in a native Session. */
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { Principal } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'
import type { ConflictAction, WorkflowTicketId } from '@deepseek-ai/dsh-true-north-workflow/types'

/** The ticket explicitly selected when a new assistance conversation starts. */
export interface WorkflowConflictBinding {
  ticketId: WorkflowTicketId
  revision: number
}

/** Required authority fact; an older reader must refuse the unknown event. */
export interface WorkflowConflictBindingChange {
  kind: 'workflow/conflict-assistance'
  version: 1
  binding: WorkflowConflictBinding
}

/** Immutable tool result; applying it still requires separate human review. */
export interface WorkflowConflictSuggestion {
  ticketId: WorkflowTicketId
  ticketRevision: number
  action: ConflictAction
  expectedRevision: string | null
  reason: string
}

/** Restored authority is confined to an own, unambiguous binding. */
export interface WorkflowConflictAssistanceView {
  restricted: boolean
  binding: WorkflowConflictBinding | null
  failure: 'invalid-binding' | null
}

/** Starting a conversation never resolves the ticket or writes domain records. */
export type WorkflowConflictBeginResult =
  | { status: 'started' | 'existing' }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'unavailable' }

/** Stable native conversation identity, returned only after a durable start or unchanged retry. */
export type WorkflowConflictOpenResult =
  | { status: 'started' | 'existing'; sessionId: SessionId }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'unavailable' }

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Owner-selected conflict context; inherited copies never confer ticket authority.
     * @persistenceAttribution
     */
    'true-north-workflow-conflict': {
      kind: 'true-north-workflow-conflict'
      ticketId: WorkflowTicketId
      revision: number
      principal?: Principal
    } & ContextFormed
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Complete immutable ticket authority for an own assistance conversation. */
    'workflow/conflict-assistance': WorkflowConflictBindingChange
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Binding for an opened assistance conversation, excluded from list summaries. */
    trueNorthWorkflowAssist: SessionProjectionSummaryExcluded<WorkflowConflictAssistanceView>
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The assistance binding could not reach a durable checkpoint. */
    'workflow-assist/persistence': Record<string, never>
  }
}
