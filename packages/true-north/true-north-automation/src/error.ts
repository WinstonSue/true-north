/**
 * Machine-readable failures owned by personal-affairs automation.
 */
import { HarnessError } from '@deepseek-ai/dsh-error'

/**
 * Handling-relevant automation failures; unknown effects require reconciliation.
 */
export type AutomationErrorCode = 'AUTOMATION_CONFIGURATION' | 'AUTOMATION_STORAGE' | 'AUTOMATION_CLOSED' | 'AUTOMATION_INVALID_INPUT' | 'AUTOMATION_REQUEST_CONFLICT' | 'AUTOMATION_NOT_FOUND' | 'AUTOMATION_PERMISSION_DENIED' | 'AUTOMATION_RESULT_UNKNOWN'
/**
 * The operation remains committed when an external effect cannot be confirmed.
 */
export class AutomationError extends HarnessError {
  /** Structural identity used by the typed remote error transport. */
  readonly isDSHRemoteError = true
  /** Errors carry no secret or user-supplied diagnostic fields. */
  readonly details: Record<string, never> = {}
  /**
   * Bind validated policy and resources to their owning lifecycle.
   * @param code - Stable recovery class.
   * @param message - Actionable diagnostic.
   * @param options - Original dependency failure.
   */
  constructor(code: AutomationErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /**
     * Automation configuration cannot admit the requested operation.
     */
    AUTOMATION_CONFIGURATION: Record<string, never>
    /**
     * Automation storage cannot safely process records.
     */
    AUTOMATION_STORAGE: Record<string, never>
    /**
     * Automation is draining admitted work.
     */
    AUTOMATION_CLOSED: Record<string, never>
    /**
     * Review the input before retrying.
     */
    AUTOMATION_INVALID_INPUT: Record<string, never>
    /**
     * Retain the original input or choose a new request identity.
     */
    AUTOMATION_REQUEST_CONFLICT: Record<string, never>
    /**
     * The selected business record no longer exists.
     */
    AUTOMATION_NOT_FOUND: Record<string, never>
    /**
     * The frozen rule or current operation does not authorize this action.
     */
    AUTOMATION_PERMISSION_DENIED: Record<string, never>
    /**
     * Reconcile the original execution before starting more work.
     */
    AUTOMATION_RESULT_UNKNOWN: Record<string, never>
  }
}
