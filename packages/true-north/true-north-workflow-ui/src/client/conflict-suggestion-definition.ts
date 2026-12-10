/** Immutable suggestion nodes derive only from successful, persisted tool results. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { WorkflowTicketId } from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowConflictSuggestion } from '@deepseek-ai/dsh-true-north-workflow-assist/types'

/** Persisted recommendation and its native call identity. */
export interface ConflictSuggestionNode {
  id: string
  suggestion: WorkflowConflictSuggestion
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One immutable recommendation, independent of later ticket changes. */
    'workflow-conflict-suggestion': ConflictSuggestionNode
  }
}

const suggestionSchema: z.ZodType<WorkflowConflictSuggestion> = z
  .object({
    ticketId: z
      .string()
      .min(1)
      .transform(value => brandString<WorkflowTicketId>(value)),
    ticketRevision: z.number().int().positive(),
    action: z.enum(['retryWithRevision', 'skipEdge', 'cancelPlan', 'acceptCurrent', 'openInteraction']),
    expectedRevision: z.string().nullable(),
    reason: z.string().min(1),
  })
  .strict()
const metadataSchema = z
  .object({
    kind: z.literal('true-north-workflow-conflict-resolution'),
    value: z.object({ state: z.literal('awaiting_review'), suggestion: suggestionSchema }).strict(),
  })
  .strict()

/**
 * Decode the presentation metadata without treating ordinary result text as a decision.
 * @param value - Untrusted persisted tool metadata.
 * @returns a validated immutable suggestion, or absence for other or malformed results.
 */
export function conflictSuggestion(value: unknown): WorkflowConflictSuggestion | undefined {
  const parsed = metadataSchema.safeParse(value)
  return parsed.success ? parsed.data.value.suggestion : undefined
}

/** Native conversation indexing keeps recommendations visible after the tool process collapses. */
export const conflictSuggestionDefinition: ConversationNodeDefinition<ConflictSuggestionNode> = {
  kind: 'workflow-conflict-suggestion',
  target: 'chat',
  match: event =>
    event.type === 'tool/result' && !event.data.message.isError && conflictSuggestion(event.data.meta)
      ? { id: event.data.message.toolCallId, role: 'start' }
      : null,
  start: (_context, match) => {
    if (match.event.type !== 'tool/result') throw new Error('A conflict suggestion requires its matching tool result')
    const suggestion = conflictSuggestion(match.event.data.meta)
    if (!suggestion) throw new Error('A conflict suggestion requires validated presentation metadata')
    return { id: match.event.data.message.toolCallId, suggestion }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    const start = context.start
    if (!start || !context.state) return null
    return {
      key: context.key,
      kind: 'workflow-conflict-suggestion',
      id: context.id,
      target: 'chat',
      anchorSeq: start.event.seq,
      location: start.location,
      visibility: 'hidden',
      data: context.state,
    } satisfies ChatNode<'workflow-conflict-suggestion'>
  },
}
