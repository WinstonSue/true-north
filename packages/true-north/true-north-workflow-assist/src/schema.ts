/** Validation of required persisted conflict authority. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkflowTicketId } from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowConflictBindingChange } from './types.ts'

/** Exact owner-selected ticket version, retained across admission retries. */
export const bindingSchema = z
  .object({
    ticketId: z
      .string()
      .min(1)
      .transform(value => brandString<WorkflowTicketId>(value)),
    revision: z.number().int().positive(),
  })
  .strict()

/** Required binding generation; malformed or incompatible facts grant no authority. */
export const bindingChangeSchema: z.ZodType<WorkflowConflictBindingChange> = z
  .object({
    kind: z.literal('workflow/conflict-assistance'),
    version: z.literal(1),
    binding: bindingSchema,
  })
  .strict()
