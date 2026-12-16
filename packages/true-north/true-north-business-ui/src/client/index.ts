/** Native Session suggestion cards and extensible right-sidebar review. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-true-north-business/types'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { SuggestionCard, SuggestionCards, SuggestionPreview, type OpenSuggestion, type ReviewActions, type SuggestionCardsActions, type SuggestionEditorOwner } from './Review.tsx'
import { proposalDefinition } from './definition.ts'
import { proposalId } from './address.ts'
import { provideBusinessConfirmation } from './confirmation.ts'
import { en, zh, type BusinessLocaleKey } from './locales.ts'

export type { SuggestionEditorOwner } from './Review.tsx'
export { BusinessConfirmationController } from './confirmation.ts'
export type { AppliedBusinessProposal, BusinessConfirmationContinuation } from './confirmation.ts'
export { canQuickConfirm, proposalRiskTier, type BusinessSuggestionRiskTier } from './risk.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { /** Suggestion review and confirmation. */ trueNorthBusiness: BusinessLocaleKey }
  interface SlotMap {
    /** Domain-owned fields; shared review owns all confirmation actions. */
    'business.suggestion.editor': { kind: 'keyed'; scope: 'session'; owner: SuggestionEditorOwner }
  }
}

/** Native UI and remote confirmation dependencies. */
export const inject = ['slots', 'locale', 'uiConversation', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'remote', 'remote.trueNorthBusiness', 'layout', 'trueNorthNavigation']

/**
 * Register the projection-backed Chat node and its shared sidebar editor position.
 * @param ctx - Client owner of dictionaries, definitions, slots and navigation.
 */
export function apply(ctx: Context): void {
  const confirmation = provideBusinessConfirmation(ctx, { beginNavigation: () => ctx.layout.beginNavigation(),
    report: (error) => { ctx.logger.error(error) } })
  const id = '@deepseek-ai/dsh-true-north-business-ui'
  const t = ctx.locale.bind('trueNorthBusiness')
  ctx.effect(() => ctx.locale.register('trueNorthBusiness', { en, zh }), 'business: dictionaries')
  ctx.effect(() => ctx.uiConversation.events.register(proposalDefinition), 'business: conversation definition')
  ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind: 'business-suggestion', patterns: ['dsh-resource://business-suggestion/**'],
    priority: 'builtin', keepMounted: ctx.sidebarRight.workbench, canOpen: address => proposalId(address) !== undefined, title: () => t('title'),
  }), 'business: sidebar type')
  const cardActionsFor = (sessionId: SessionId): OpenSuggestion => ({
    open: (proposal) => {
      ctx.sidebarRight.openResourceIn(sessionId, `dsh-resource://business-suggestion/${encodeURIComponent(proposal)}`)
    },
    quickConfirm: (ref, input, kind, lifetime) =>
      confirmation.confirm(kind, ref, lifetime, () => ctx.remote.trueNorthBusiness.confirm(sessionId, ref, input)),
    quickDismiss: ref => ctx.remote.trueNorthBusiness.dismiss(sessionId, ref),
  })
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({ name: 'conversation.chat.node', key: 'business-proposal', locale: 'trueNorthBusiness',
    inject: cardActionsFor,
  }, SuggestionCard))
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({ name: 'conversation.chat.turnTail', id, locale: 'trueNorthBusiness',
    inject: (sessionId: SessionId): SuggestionCardsActions => {
      const binding = ctx.sessions.binding(sessionId)
      if (!binding) throw new Error('Business suggestions require a bound Session')
      const chat = ctx.uiConversation.binding(binding).target('chat')
      return {
        ...cardActionsFor(sessionId),
        keyedHooks: { suggestions: (turn) => {
          const snapshot = chat.getSnapshot()
          if (!snapshot) throw new Error('Business suggestions require a Chat target')
          return snapshot.nodes.turnDataSource(Number(turn), 'business-proposal')
        } },
      }
    },
  }, SuggestionCards))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id, locale: 'trueNorthBusiness',
    children: { 'business.suggestion.editor': { kind: 'keyed', scope: 'session' } },
    inject: (sessionId: SessionId): ReviewActions => ({
      workbenchAccent: ctx.trueNorthNavigation.workbenchAccent,
      save: (ref, input) => ctx.remote.trueNorthBusiness.saveDraft(sessionId, ref, input),
      confirm: (ref, input, kind, lifetime, dockedTab) => confirmation.confirm(kind, ref, lifetime,
        () => ctx.remote.trueNorthBusiness.confirm(sessionId, ref, input), () => {
          if (dockedTab !== undefined && ctx.sidebarRight.active()?.id === dockedTab && ctx.sidebarRight.isExpanded())
            ctx.sidebarRight.toggleExpanded()
        }),
      dismiss: ref => ctx.remote.trueNorthBusiness.dismiss(sessionId, ref),
      openRecord: uri => ctx.trueNorthNavigation.openInWorkbench(uri),
      reviewPending: (ref, input) => ctx.remote.trueNorthBusiness.reviewPending(sessionId, ref, input),
      hooks: { editors: { getSnapshot: () => ctx.slots.entries('business.suggestion.editor'), subscribe: listener => ctx.slots.subscribe('business.suggestion.editor', listener) } },
    }),
  }, SuggestionPreview))
}
