/** Transaction-scoped domain refusals roll back related mutations before returning their typed outcome. */
import type { GrowthFailure } from './types.ts'

/** Internal rollback signal; storage failures retain their distinct error path. */
export class GrowthDecision extends Error {
  /** @param failure - Business refusal that must leave no partial writes. */
  constructor(readonly failure: GrowthFailure) {
    super(failure.status === 'rejected' ? failure.message : failure.status)
  }
}

/**
 * Stop a business transaction with a structured, correctable refusal.
 * @param code - Stable domain rule identifier.
 * @param message - Concrete violated rule, suitable for model diagnostics.
 * @returns never; the executor rolls the transaction back.
 */
export function rejectGrowth(code: Extract<GrowthFailure, { status: 'rejected' }>['code'], message: string): never {
  throw new GrowthDecision({ status: 'rejected', code, message })
}
