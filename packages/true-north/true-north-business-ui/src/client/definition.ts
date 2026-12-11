/** One native Chat node per independently reviewable business suggestion. */
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Session projection supplies all mutable suggestion values. */
    'business-proposal': { id: BusinessProposalId }
  }
}

/** Stable node identity; later proposal snapshots update its original transcript position. */
export const proposalDefinition: ConversationNodeDefinition<{ id: BusinessProposalId }> = {
  kind: 'business-proposal', target: 'chat',
  match: event => event.type === 'business/proposal' ? { id: event.data.proposal.id, role: event.data.proposal.revision === 1 ? 'start' : 'update' } : null,
  start: (_context, match) => {
    if (match.event.type !== 'business/proposal') throw new Error('Business proposal node requires its matching event')
    return { id: match.event.data.proposal.id }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    const start = context.start
    if (!start || !context.state) return null
    return { key: context.key, kind: 'business-proposal', id: context.id, target: 'chat', anchorSeq: start.event.seq,
      location: start.location, visibility: 'hidden', data: context.state } satisfies ChatNode<'business-proposal'>
  },
}
