/** Bounded admission and current-turn authority recovered from committed Session events. */
import { MessageId } from '@deepseek-ai/dsh-llm'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { operationId } from './schemas.ts'
import type { AutomationOperationId } from './types.ts'

/** Identified automation input admitted to the durable Session log. */
export interface AutomationInputAttempt {
  /** Exact input recorded by the native assistant. */
  readonly messageId: MessageId
  /** Logical operation that admitted the input. */
  readonly operationId: AutomationOperationId
  /** Frozen execution attempt that owns this input. */
  readonly attempt: number
}

/** Constant-size Host facts used for input recovery and current-turn result authority. */
export interface AutomationInputState {
  /** Latest durable automation input, retained after its turn ends for recovery. */
  readonly lastAutomationInput: AutomationInputAttempt | null
  /** Input authorizing the open turn until other user input is admitted. */
  readonly activeAttempt: AutomationInputAttempt | null
}

const inputSchema: z.ZodType<AutomationInputAttempt> = z.object({
  messageId: z.string().transform(MessageId), operationId, attempt: z.number().int().positive(),
})
const stateSchema: z.ZodType<AutomationInputState> = z.object({
  lastAutomationInput: inputSchema.nullable(), activeAttempt: inputSchema.nullable(),
})

/** Host-only automation input facts; unrelated context never changes result authority. */
export const automationInputProjection = {
  key: 'trueNorthAutomationInput', stateVersion: 1, stateSchema,
  init: () => ({ lastAutomationInput: null, activeAttempt: null }),
  apply: (state, event) => {
    switch (event.type) {
      case 'turn/start':
      case 'turn/end':
        return state.activeAttempt === null ? state : { ...state, activeAttempt: null }
      case 'user/message': {
        const message = event.data, source = message.source
        if (source.kind === 'automation') {
          const input = { messageId: message.id, operationId: source.operationId, attempt: source.attempt }
          return { lastAutomationInput: input, activeAttempt: input }
        }
        const kind: string = source.kind
        // These producers append context within the admitted turn, including after its input.
        if (kind === 'runtime-context' || kind === 'true-north-business') return state
        // Unknown user-message producers cannot inherit an earlier automation input's authority.
        return state.activeAttempt === null ? state : { ...state, activeAttempt: null }
      }
      default:
        return state
    }
  },
} satisfies ProjectionDefinition<'trueNorthAutomationInput', AutomationInputState>
