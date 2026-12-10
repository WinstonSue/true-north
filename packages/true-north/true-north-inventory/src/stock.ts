/** Pure quantity rules for physical stock. */
import type { MovementType } from './types.ts'

/**
 * Calculate a finite, nonnegative resulting balance.
 * @param current - Committed quantity at the selected location.
 * @param type - Receipt, issue, or stocktake.
 * @param quantity - Positive quantity for receipt or issue; ignored for stocktake.
 * @param targetQuantity - Nonnegative stocktake result; ignored for receipt or issue.
 * @returns signed change and next quantity, or the validation decision.
 */
export function applyQuantityDelta(
  current: number,
  type: MovementType,
  quantity?: number,
  targetQuantity?: number,
): { delta: number; next: number } | { error: 'invalidQuantity' | 'insufficientStock' } {
  if (type === 'adjust') {
    if (targetQuantity === undefined || !Number.isFinite(targetQuantity) || targetQuantity < 0)
      return { error: 'invalidQuantity' }
    return { delta: targetQuantity - current, next: targetQuantity }
  }
  if (quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) return { error: 'invalidQuantity' }
  const delta = type === 'inbound' ? quantity : -quantity
  const next = current + delta
  if (!Number.isFinite(next)) return { error: 'invalidQuantity' }
  return next < 0 ? { error: 'insufficientStock' } : { delta, next }
}
