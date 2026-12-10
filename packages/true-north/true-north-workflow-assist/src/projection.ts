/** Recover required ticket authority and suppress duplicate native investigation requests. */
import { z } from 'zod'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { bindingSchema, bindingChangeSchema } from './schema.ts'
const viewSchema = z
  .object({
    restricted: z.boolean(),
    binding: bindingSchema.nullable(),
    failure: z.literal('invalid-binding').nullable(),
  })
  .strict()
const stateSchema = z
  .object({
    inheritedEventCount: z.number().int().nonnegative().transform(SessionLogOffset),
    ownBindingAllowed: z.boolean(),
    requested: z.boolean(),
    view: viewSchema,
  })
  .strict()

/** Fixed-size checkpoint; inherited bindings restrict tools without granting authority. */
export type AssistanceState = z.infer<typeof stateSchema>

/** Required binding facts confer authority; source metadata only suppresses duplicate requests. */
export const assistanceProjection = {
  key: 'trueNorthWorkflowAssist',
  stateVersion: 2,
  stateSchema,
  init: (header, inheritedEventCount) => ({
    inheritedEventCount,
    ownBindingAllowed: !header.isSeeded && header.origin !== 'subagent',
    requested: false,
    view: { restricted: false, binding: null, failure: null },
  }),
  apply(state, event) {
    if (event.type === 'workflow/conflict-assistance') {
      if (!state.ownBindingAllowed || event.seq < state.inheritedEventCount)
        return state.view.restricted ? state : { ...state, view: { ...state.view, restricted: true } }
      const parsed = bindingChangeSchema.safeParse(event.data)
      const previous = state.view.binding
      if (
        !parsed.success ||
        state.view.failure ||
        (previous &&
          (previous.ticketId !== parsed.data.binding.ticketId || previous.revision !== parsed.data.binding.revision))
      )
        return state.view.failure
          ? state
          : { ...state, view: { restricted: true, binding: null, failure: 'invalid-binding' } }
      return previous ? state : { ...state, view: { restricted: true, binding: parsed.data.binding, failure: null } }
    }
    if (!state.ownBindingAllowed || event.seq < state.inheritedEventCount || !state.view.binding || state.requested)
      return state
    const messages =
      event.type === 'agent/inbox/spliced' ? event.data.inserted : event.type === 'user/message' ? [event.data] : []
    for (const { source } of messages) {
      if (
        source.kind === 'true-north-workflow-conflict' &&
        source.ticketId === state.view.binding.ticketId &&
        source.revision === state.view.binding.revision
      )
        return { ...state, requested: true }
    }
    return state
  },
  wire: { summary: false, viewSchema, view: state => state.view },
} satisfies ProjectionDefinition<'trueNorthWorkflowAssist', AssistanceState>
