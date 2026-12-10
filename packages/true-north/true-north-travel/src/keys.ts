/** Stable cross-domain request identities derived from the reviewed resource revision. */
/**
 * Identify one immutable dispatch request for an action version.
 * @param id - Travel action identity.
 * @param revision - Reviewed action revision.
 * @returns immutable dispatch identity.
 */
export function actionDispatchKey(id: string, revision: number): string { return `travel:action:${id}:requestActionDispatch:r${revision}` }
/**
 * Identify one immutable posting request for a purchase version.
 * @param id - Travel purchase identity.
 * @param revision - Reviewed purchase revision.
 * @returns immutable posting identity.
 */
export function purchasePostingKey(id: string, revision: number): string {
  return `travel:purchase:${id}:requestPurchasePosting:r${revision}`
}
