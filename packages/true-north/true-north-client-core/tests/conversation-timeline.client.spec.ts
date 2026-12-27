/** UI-free conversation timeline fold tests covering streaming, tools, proposals, conflicts, and pending echoes. */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { LlmAttemptId, MessageId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { BusinessKindId, BusinessProposal, BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { foldConversationTimeline } from '../src/conversation/timeline.ts'

describe('true-north-client-core conversation timeline', () => {
  it('folds durable messages, tool results, proposals, live chunks, and pending submissions', () => {
    const callId = brandString<ToolCallId>('call-1')
    const proposalId = brandString<BusinessProposalId>('prop-1')
    const draftProposal: BusinessProposal = {
      id: proposalId,
      revision: 1,
      kind: brandString<BusinessKindId>('growth.create-todo'),
      title: 'Buy milk',
      turn: 1,
      input: { name: 'Buy milk' },
      phase: 'draft',
    }
    const entries: SessionEventLikeEntry[] = [
      {
        type: 'event',
        event: {
          seq: SessionSeq(0),
          time: 100,
          type: 'user/message',
          surfaceOp: 'append',
          data: {
            id: brandString<MessageId>('m-1'),
            role: 'user',
            source: { kind: 'user' },
            content: [{ type: 'text', text: 'Remind me to buy milk' }],
          },
        } satisfies SessionEvent<'user/message'>,
      },
      {
        type: 'event',
        event: {
          seq: SessionSeq(1),
          time: 110,
          type: 'assistant/message',
          surfaceOp: 'append',
          data: {
            turn: 1,
            step: 1,
            stream: [],
            message: {
              id: brandString<MessageId>('m-2'),
              role: 'assistant',
              source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
              content: [
                { type: 'reasoning', text: 'User wants a todo.' },
                { type: 'text', text: 'I drafted a to-do for you.' },
                { type: 'tool-call', id: callId, name: 'suggest_todo', arguments: '{"name":"Buy milk"}' },
              ],
            },
          },
        } satisfies SessionEvent<'assistant/message'>,
      },
      {
        type: 'event',
        event: {
          seq: SessionSeq(2),
          time: 120,
          type: 'tool/result',
          surfaceOp: 'append',
          data: {
            turn: 1,
            step: 1,
            message: {
              id: brandString<MessageId>('m-3'),
              role: 'tool',
              source: { kind: 'tool', callId },
              toolCallId: callId,
              content: [{ type: 'text', text: 'Suggested to-do created' }],
              isError: false,
            },
          },
        } satisfies SessionEvent<'tool/result'>,
      },
      {
        type: 'event',
        event: {
          seq: SessionSeq(3),
          time: 130,
          type: 'business/proposal',
          data: {
            kind: 'business/proposal',
            version: 1,
            proposal: draftProposal,
          },
        } as SessionEvent,
      },
      {
        type: 'transient',
        event: {
          type: 'assistant/live-chunk',
          seq: 4,
          time: 140,
          data: {
            attemptId: brandString<LlmAttemptId>('attempt-1'),
            turn: 2,
            step: 1,
            chunk: { type: 'text-delta', index: 0, text: 'Streaming...' },
          },
        },
      },
    ]

    const items = foldConversationTimeline({
      entries,
      pendingSubmissions: [{
        requestId: brandString<SessionRequestId>('req-1'),
        placement: 'transcript',
        time: 150,
        text: 'Follow up',
        attachments: [],
      }],
      businessView: { proposals: { [proposalId]: draftProposal }, failure: null },
    })

    expect(items.map(item => item.kind)).toEqual(['user', 'assistant', 'proposal', 'assistant', 'user'])
    const assistant = items[1]
    expect(assistant?.kind === 'assistant' && assistant.reasoning).toBe('User wants a todo.')
    expect(assistant?.kind === 'assistant' && assistant.toolCalls[0]?.status).toBe('completed')
    const proposal = items[2]
    expect(proposal?.kind === 'proposal' && proposal.proposal.title).toBe('Buy milk')
    const live = items[3]
    expect(live?.kind === 'assistant' && live.streaming && live.text).toBe('Streaming...')
    const pending = items[4]
    expect(pending?.kind === 'user' && pending.pending && pending.text).toBe('Follow up')
  })
})
