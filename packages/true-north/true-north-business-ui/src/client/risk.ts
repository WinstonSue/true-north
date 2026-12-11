/** Risk-tier classification for business suggestions controlling inline quick confirmation. */
import type { BusinessKindId, BusinessProposal } from '@deepseek-ai/dsh-true-north-business/types'

/**
 * Confirmation tier for one suggestion kind:
 * - `'low'`: reversible single-record creation eligible for one-click confirmation from Chat.
 * - `'review'`: multi-entity, stateful mutation, or unrecognized kind requiring full sidebar review first.
 */
export type BusinessSuggestionRiskTier = 'low' | 'review'

const LOW_RISK_QUICK_CONFIRM_KINDS: ReadonlySet<string> = new Set([
  'expense.create-transaction',
  'growth.create-todo',
  'library.create-bookmark',
  'inventory.create-item',
])

/**
 * Classify a business suggestion kind into its confirmation risk tier.
 * @param kind - Registered business suggestion kind identifier.
 * @returns `'low'` for reversible single-record creates; `'review'` otherwise.
 */
export function proposalRiskTier(kind: BusinessKindId): BusinessSuggestionRiskTier {
  return LOW_RISK_QUICK_CONFIRM_KINDS.has(kind) ? 'low' : 'review'
}

/**
 * Determine whether a proposal can offer one-click inline confirmation directly on its Chat card.
 * Proposals that are already committing/settled, belong to a review-required kind, or carry a prior
 * domain failure always route through the full sidebar review form.
 * @param proposal - Current durable proposal snapshot.
 * @returns `true` when inline quick confirmation is safe to expose.
 */
export function canQuickConfirm(proposal: BusinessProposal): boolean {
  return proposal.phase === 'draft' && proposal.failure === undefined && proposalRiskTier(proposal.kind) === 'low'
}
