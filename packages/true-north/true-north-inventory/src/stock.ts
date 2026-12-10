/** Pure quantity rules for physical stock using scaled fixed-point normalization. */
import type { MovementType } from './types.ts'

const QUANTITY_SCALE = 1_000_000

/**
 * Normalize a finite stock quantity to 6 decimal places to avoid IEEE-754 drift (e.g. `0.3 - 0.1 - 0.2`).
 * @param value - Finite numeric quantity.
 * @returns normalized quantity with `-0` coerced to `0`.
 */
export function normalizeQuantity(value: number): number {
  const scaled = Math.round(value * QUANTITY_SCALE) / QUANTITY_SCALE
  return Object.is(scaled, -0) ? 0 : scaled
}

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
  const base = normalizeQuantity(current)
  if (type === 'adjust') {
    if (targetQuantity === undefined || !Number.isFinite(targetQuantity) || targetQuantity < 0)
      return { error: 'invalidQuantity' }
    const next = normalizeQuantity(targetQuantity)
    return { delta: normalizeQuantity(next - base), next }
  }
  if (quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) return { error: 'invalidQuantity' }
  const step = normalizeQuantity(quantity)
  if (step <= 0) return { error: 'invalidQuantity' }
  const delta = type === 'inbound' ? step : -step
  const next = normalizeQuantity(base + delta)
  if (!Number.isFinite(next)) return { error: 'invalidQuantity' }
  return next < 0 ? { error: 'insufficientStock' } : { delta, next }
}
