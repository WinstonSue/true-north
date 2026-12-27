/** UI-free Session event timeline fold shared by companion clients without PC conversation UI dependencies. */
import type { PendingSubmission, SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock, LlmFailure, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { BusinessProposal, BusinessProposalId, BusinessView } from '@deepseek-ai/dsh-true-north-business/types'
import type { WorkflowConflictSuggestion } from '@deepseek-ai/dsh-true-north-workflow-assist/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkflowTicketId } from '@deepseek-ai/dsh-true-north-workflow/types'
import { z } from 'zod'

/** One tool call and its settled outcome inside an assistant turn. */
export interface TimelineToolCall {
  readonly id: ToolCallId
  readonly name: string
  readonly argumentsText: string
  readonly status: 'running' | 'completed' | 'error'
  readonly outputText?: string
  readonly errorReason?: string
}

/** One user-authored prompt turn entry (durable or optimistic local echo). */
export interface TimelineUserItem {
  readonly kind: 'user'
  readonly key: string
  readonly time: number
  readonly text: string
  readonly images: readonly (ImageAttachmentRef | { readonly previewUrl: string; readonly name?: string })[]
  readonly files: readonly FileAttachmentRef[]
  readonly pending: boolean
}

/** One assistant step entry (durable settlement or live streaming accumulation). */
export interface TimelineAssistantItem {
  readonly kind: 'assistant'
  readonly key: string
  readonly turn: number
  readonly step: number
  readonly time: number
  readonly text: string
  readonly reasoning: string
  readonly toolCalls: readonly TimelineToolCall[]
  readonly streaming: boolean
  readonly interrupted: boolean
}

/** One durable business suggestion card anchored to its invoking turn. */
export interface TimelineProposalItem {
  readonly kind: 'proposal'
  readonly key: string
  readonly turn: number
  readonly proposalId: BusinessProposalId
  readonly proposal: BusinessProposal
}

/** One immutable workflow conflict suggestion derived from a tool result. */
export interface TimelineConflictSuggestionItem {
  readonly kind: 'conflict-suggestion'
  readonly key: string
  readonly turn: number
  readonly callId: ToolCallId
  readonly suggestion: WorkflowConflictSuggestion
}

/** Terminal notice for an errored or max-token turn. */
export interface TimelineNoticeItem {
  readonly kind: 'notice'
  readonly key: string
  readonly turn: number
  readonly time: number
  readonly severity: 'error' | 'warning'
  readonly code: string
  readonly message: string
}

/** Platform-independent conversation timeline item rendered by mobile chat views. */
export type ConversationTimelineItem =
  | TimelineUserItem
  | TimelineAssistantItem
  | TimelineProposalItem
  | TimelineConflictSuggestionItem
  | TimelineNoticeItem

/** Inputs consumed by {@link foldConversationTimeline}. */
export interface FoldTimelineInput {
  /** Contiguous Session event window including transient live chunks. */
  readonly entries: readonly SessionEventLikeEntry[]
  /** Optimistic local prompt echoes not yet visible in durable events. */
  readonly pendingSubmissions: readonly PendingSubmission[]
  /** Current business proposal projection for the open Session, if available. */
  readonly businessView?: BusinessView | undefined
}

const conflictSuggestionSchema: z.ZodType<WorkflowConflictSuggestion> = z
  .object({
    ticketId: z.string().min(1).transform(value => brandString<WorkflowTicketId>(value)),
    ticketRevision: z.number().int().positive(),
    action: z.enum(['retryWithRevision', 'skipEdge', 'cancelPlan', 'acceptCurrent', 'openInteraction']),
    expectedRevision: z.string().nullable(),
    reason: z.string().min(1),
  })
  .strict()

const conflictMetadataSchema = z
  .object({
    kind: z.literal('true-north-workflow-conflict-resolution'),
    value: z.object({ state: z.literal('awaiting_review'), suggestion: conflictSuggestionSchema }).strict(),
  })
  .strict()

/**
 * Extract a validated workflow conflict resolution suggestion from persisted tool result metadata.
 * @param meta - Untrusted tool result metadata value.
 * @returns Validated immutable conflict suggestion, or undefined when absent or malformed.
 */
export function parseConflictSuggestionMeta(meta: unknown): WorkflowConflictSuggestion | undefined {
  const parsed = conflictMetadataSchema.safeParse(meta)
  return parsed.success ? parsed.data.value.suggestion : undefined
}

function isHumanUserMessage(source: { readonly kind: string } | undefined): boolean {
  if (!source) return true
  return source.kind === 'user' || source.kind === 'user-rpc'
}

function extractTextAndAttachments(blocks: string | readonly ContentBlock[]): {
  text: string
  images: ImageAttachmentRef[]
  files: FileAttachmentRef[]
} {
  if (typeof blocks === 'string') return { text: blocks, images: [], files: [] }
  const textParts: string[] = []
  const images: ImageAttachmentRef[] = []
  const files: FileAttachmentRef[] = []
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        if (block.text) textParts.push(block.text)
        break
      case 'image':
        images.push(block.attachment)
        break
      case 'file':
        files.push(block.attachment)
        break
      default:
        break
    }
  }
  return { text: textParts.join('\n'), images, files }
}

function extractAssistantContent(blocks: readonly ContentBlock[]): {
  text: string
  reasoning: string
  toolCalls: Map<ToolCallId, TimelineToolCall>
} {
  const textParts: string[] = []
  const reasoningParts: string[] = []
  const toolCalls = new Map<ToolCallId, TimelineToolCall>()
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        textParts.push(block.text)
        break
      case 'reasoning':
        reasoningParts.push(block.text)
        break
      case 'tool-call':
        toolCalls.set(block.id, {
          id: block.id,
          name: block.name,
          argumentsText: block.arguments,
          status: 'running',
        })
        break
      default:
        break
    }
  }
  return {
    text: textParts.join(''),
    reasoning: reasoningParts.join(''),
    toolCalls,
  }
}

function toolResultText(content: string | readonly ContentBlock[]): string {
  if (typeof content === 'string') return content
  return content
    .flatMap(block => block.type === 'text' ? [block.text] : [])
    .join('\n')
}

function describeFailure(failure: LlmFailure): string {
  return failure.message || failure.code
}

/**
 * Fold a Session's durable event window, transient stream chunks, pending submissions,
 * and business projection into an ordered list of UI-agnostic timeline items.
 * @param input - Event window entries, pending echoes, and optional business proposal view.
 * @returns Ordered timeline items ready for presentation by any client surface.
 */
export function foldConversationTimeline(input: FoldTimelineInput): readonly ConversationTimelineItem[] {
  const items: ConversationTimelineItem[] = []
  const toolCallIndex = new Map<ToolCallId, { itemIndex: number; callIndex: number }>()
  const seenProposals = new Set<BusinessProposalId>()
  const proposalFallback = new Map<BusinessProposalId, BusinessProposal>()

  interface LiveAccumulator {
    readonly key: string
    readonly turn: number
    readonly step: number
    readonly time: number
    text: string
    reasoning: string
    readonly toolCalls: Map<number, { id: ToolCallId; name: string; argumentsText: string }>
  }
  const liveByAttempt = new Map<string, LiveAccumulator>()

  for (const entry of input.entries) {
    if (entry.type === 'transient') {
      const { attemptId, turn, step, chunk } = entry.event.data
      let live = liveByAttempt.get(attemptId)
      if (!live) {
        live = {
          key: `live:${attemptId}`,
          turn,
          step,
          time: entry.event.time,
          text: '',
          reasoning: '',
          toolCalls: new Map(),
        }
        liveByAttempt.set(attemptId, live)
      }
      switch (chunk.type) {
        case 'text-delta':
          live.text += chunk.text
          break
        case 'reasoning-delta':
          live.reasoning += chunk.text
          break
        case 'tool-call-delta': {
          const existing = live.toolCalls.get(chunk.index)
          if (existing) {
            if (chunk.name) existing.name = chunk.name
            existing.argumentsText += chunk.argumentsDelta
          } else {
            live.toolCalls.set(chunk.index, {
              id: chunk.id,
              name: chunk.name ?? '',
              argumentsText: chunk.argumentsDelta,
            })
          }
          break
        }
        default:
          break
      }
      continue
    }

    const event = entry.event
    switch (event.type) {
      case 'user/message': {
        if (!isHumanUserMessage(event.data.source)) break
        const { text, images, files } = extractTextAndAttachments(event.data.content)
        if (!text && images.length === 0 && files.length === 0) break
        items.push({
          kind: 'user',
          key: `user:${String(event.seq)}`,
          time: event.time,
          text,
          images,
          files,
          pending: false,
        })
        break
      }
      case 'assistant/message': {
        const extracted = extractAssistantContent(event.data.message.content)
        const calls = [...extracted.toolCalls.values()]
        const itemIndex = items.length
        items.push({
          kind: 'assistant',
          key: `assistant:${String(event.seq)}`,
          turn: event.data.turn,
          step: event.data.step,
          time: event.time,
          text: extracted.text,
          reasoning: extracted.reasoning,
          toolCalls: calls,
          streaming: false,
          interrupted: event.data.interrupted === true,
        })
        calls.forEach((call, callIndex) => {
          toolCallIndex.set(call.id, { itemIndex, callIndex })
        })
        break
      }
      case 'tool/call': {
        const existing = toolCallIndex.get(event.data.callId)
        if (existing) break
        const last = items[items.length - 1]
        if (last?.kind === 'assistant' && last.turn === event.data.turn && last.step === event.data.step) {
          const nextCalls: TimelineToolCall[] = [
            ...last.toolCalls,
            {
              id: event.data.callId,
              name: event.data.name,
              argumentsText: event.data.arguments,
              status: 'running',
            },
          ]
          items[items.length - 1] = { ...last, toolCalls: nextCalls }
          toolCallIndex.set(event.data.callId, { itemIndex: items.length - 1, callIndex: nextCalls.length - 1 })
        }
        break
      }
      case 'tool/result': {
        const callId = event.data.message.toolCallId
        const ref = toolCallIndex.get(callId)
        if (ref) {
          const owner = items[ref.itemIndex]
          if (owner?.kind === 'assistant') {
            const target = owner.toolCalls[ref.callIndex]
            if (target) {
              const updated: TimelineToolCall = {
                ...target,
                status: event.data.message.isError ? 'error' : 'completed',
                outputText: toolResultText(event.data.message.content),
                ...(event.data.error?.reason ? { errorReason: event.data.error.reason } : {}),
              }
              const nextCalls = owner.toolCalls.map((call, idx) => idx === ref.callIndex ? updated : call)
              items[ref.itemIndex] = { ...owner, toolCalls: nextCalls }
            }
          }
        }
        if (!event.data.message.isError) {
          const conflict = parseConflictSuggestionMeta(event.data.meta)
          if (conflict) {
            items.push({
              kind: 'conflict-suggestion',
              key: `conflict:${String(callId)}`,
              turn: event.data.turn,
              callId,
              suggestion: conflict,
            })
          }
        }
        break
      }
      case 'business/proposal': {
        const proposal = event.data.proposal
        proposalFallback.set(proposal.id, proposal)
        if (!seenProposals.has(proposal.id)) {
          seenProposals.add(proposal.id)
          const authoritative = input.businessView && Object.hasOwn(input.businessView.proposals, proposal.id)
            ? input.businessView.proposals[proposal.id]
            : undefined
          items.push({
            kind: 'proposal',
            key: `proposal:${String(proposal.id)}`,
            turn: proposal.turn,
            proposalId: proposal.id,
            proposal: authoritative ?? proposal,
          })
        }
        break
      }
      case 'turn/end': {
        const reason = event.data.reason
        if (reason.kind === 'error') {
          items.push({
            kind: 'notice',
            key: `notice:${String(event.seq)}`,
            turn: event.data.turn,
            time: event.time,
            severity: 'error',
            code: reason.error.code,
            message: describeFailure(reason.error),
          })
        } else if (reason.kind === 'max-tokens') {
          items.push({
            kind: 'notice',
            key: `notice:${String(event.seq)}`,
            turn: event.data.turn,
            time: event.time,
            severity: 'warning',
            code: 'max-tokens',
            message: 'max-tokens',
          })
        }
        break
      }
      default:
        break
    }
  }

  // Update proposal items to latest log state when no authoritative projection arrived yet.
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item?.kind !== 'proposal') continue
    const projected = input.businessView && Object.hasOwn(input.businessView.proposals, item.proposalId)
      ? input.businessView.proposals[item.proposalId]
      : proposalFallback.get(item.proposalId)
    if (projected && projected !== item.proposal) {
      items[i] = { ...item, proposal: projected }
    }
  }

  // Append active live-streaming assistant attempts.
  for (const live of liveByAttempt.values()) {
    const calls: TimelineToolCall[] = [...live.toolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call]) => ({
        id: call.id,
        name: call.name,
        argumentsText: call.argumentsText,
        status: 'running',
      }))
    if (!live.text && !live.reasoning && calls.length === 0) continue
    items.push({
      kind: 'assistant',
      key: live.key,
      turn: live.turn,
      step: live.step,
      time: live.time,
      text: live.text,
      reasoning: live.reasoning,
      toolCalls: calls,
      streaming: true,
      interrupted: false,
    })
  }

  // Append optimistic pending local submissions.
  for (const submission of input.pendingSubmissions) {
    if (submission.placement !== 'transcript') continue
    const images: { readonly previewUrl: string; readonly name?: string }[] = []
    const files: FileAttachmentRef[] = []
    for (const attachment of submission.attachments) {
      if (attachment.type === 'image') {
        images.push({
          previewUrl: attachment.value.previewUrl,
          ...(attachment.value.name === undefined ? {} : { name: attachment.value.name }),
        })
      } else {
        files.push(attachment.value)
      }
    }
    items.push({
      kind: 'user',
      key: `pending:${String(submission.requestId)}`,
      time: submission.time,
      text: submission.text,
      images,
      files,
      pending: true,
    })
  }

  return items
}
