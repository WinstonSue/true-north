/** Session-local sidebar navigation for an existing proposal. */
import type { BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'

/**
 * Read a proposal id from its sidebar address.
 * @param address - Untrusted navigation address.
 * @returns decoded id for this feature, or undefined for invalid addresses.
 */
export function proposalId(address: string): BusinessProposalId | undefined {
  try {
    const url = new URL(address)
    if (url.protocol !== 'dsh-resource:' || url.hostname !== 'business-suggestion' || url.search || url.hash) return undefined
    const id = decodeURIComponent(url.pathname.slice(1))
    return id && !id.includes('/') ? id as BusinessProposalId : undefined
  } catch (_error) { return undefined }
}
