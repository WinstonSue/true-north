/** Current Growth tool-call timestamps are restored from native Session events without retaining completed history. */
import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

/** Only unfinished Growth calls require their exact logged calendar time. */
export type GrowthCallTimes = Record<string, number>

/** Host-only pending calls; result and step/turn settlement release their timestamps. */
export const growthCallTimeProjection = {
  key: 'trueNorthGrowthCalls',
  stateVersion: 1,
  stateSchema: z.record(z.string(), z.number()),
  init: (): GrowthCallTimes => ({}),
  apply(state, event) {
    switch (event.type) {
      case 'tool/call':
        if (
          event.data.name !== 'suggest_todo' &&
          event.data.name !== 'decompose_goal' &&
          event.data.name !== 'decompose_task'
        )
          return state
        return { ...state, [event.data.callId]: event.time }
      case 'tool/result':
        if (!Object.hasOwn(state, event.data.message.toolCallId)) return state
        return Object.fromEntries(Object.entries(state).filter(([id]) => id !== event.data.message.toolCallId))
      case 'step/end':
      case 'turn/end':
      case 'session/end-seed':
        return Object.keys(state).length ? {} : state
      default:
        return state
    }
  },
} satisfies ProjectionDefinition<'trueNorthGrowthCalls', GrowthCallTimes>
