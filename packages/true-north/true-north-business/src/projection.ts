/** Native Session projection for durable suggestions and user decisions. */
import { isDeepStrictEqual } from 'node:util'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { z } from 'zod'
import { changeSchema, stateSchema, viewSchema } from './schema.ts'
import type { BusinessProposal } from './types.ts'

/** Recoverable values; execution itself remains outside the fold. */
export type BusinessState = z.infer<typeof stateSchema>

function validTransition(previous: BusinessProposal | undefined, next: BusinessProposal): boolean {
  if (!previous) return next.revision === 1 && next.phase === 'draft'
  if (next.kind !== previous.kind || next.turn !== previous.turn || next.revision !== previous.revision + 1) return false
  switch (previous.phase) {
    case 'draft': return next.phase === 'draft' || next.phase === 'dismissed'
      || next.phase === 'committing' && next.pendingReview === undefined
    case 'committing':
      if (next.title !== previous.title) return false
      if (next.phase === 'committing') return next.commandId === previous.commandId
        && next.pendingReview?.fromRevision === previous.revision
      return isDeepStrictEqual(next.input, previous.input)
        && (next.phase === 'applied' && next.commandId === previous.commandId || next.phase === 'draft' && next.failure !== undefined)
    case 'applied': case 'dismissed': return false
  }
}

/** Full-snapshot fold; unrelated events retain the published view reference. */
export const businessProjection = {
  key: 'trueNorthBusiness', stateVersion: 2, stateSchema,
  init: (_header, inheritedEventCount) => ({
    inheritedEventCount, view: { proposals: {}, failure: null }, followups: {}, pendingStatus: {},
  }),
  apply(state, event) {
    if (event.seq < state.inheritedEventCount || state.view.failure !== null) return state
    if (event.type === 'agent/inbox/spliced' || event.type === 'user/message') {
      const messages = event.type === 'user/message' ? [event.data] : event.data.inserted
      for (const { source } of messages) {
        if (source.kind !== 'true-north-followup' || !Object.hasOwn(state.followups, source.commandId)) continue
        const followups = Object.fromEntries(Object.entries(state.followups).filter(([id]) => id !== source.commandId))
        state = { ...state, followups }
      }
    }
    if (event.type === 'user/message' && event.data.source.kind === 'true-north-business') {
      const through = event.data.source.through
      const pendingStatus = Object.fromEntries(Object.entries(state.pendingStatus).filter(([, seq]) => seq > through))
      return Object.keys(pendingStatus).length === Object.keys(state.pendingStatus).length ? state : { ...state, pendingStatus }
    }
    if (event.type !== 'business/proposal') return state
    const parsed = changeSchema.safeParse(event.data)
    const proposal = parsed.success ? parsed.data.proposal : undefined
    const previous = proposal && Object.hasOwn(state.view.proposals, proposal.id) ? state.view.proposals[proposal.id] : undefined
    if (!proposal || !validTransition(previous, proposal)) return { ...state, view: { ...state.view, failure: 'invalid-record' } }
    return {
      ...state,
      view: { failure: null, proposals: { ...state.view.proposals, [proposal.id]: proposal } },
      followups: proposal.phase === 'applied' && proposal.receipt.output.requestFollowup === true
        ? { ...state.followups, [proposal.commandId]: proposal.id } : state.followups,
      pendingStatus: proposal.revision > 1 ? { ...state.pendingStatus, [proposal.id]: event.seq } : state.pendingStatus,
    }
  },
  wire: { summary: false, viewSchema, view: state => state.view },
} satisfies ProjectionDefinition<'trueNorthBusiness', BusinessState>
