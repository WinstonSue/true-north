/** Model-authored aliases select suggestions only from the current root conversation. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

const fields = z.record(z.string(), z.json())
const contribution = z
  .string()
  .min(1)
  .transform(value => brandString<W.WorkflowContributionId>(value))
/** Complete JSON draft request; graph and binding semantics are validated by the workflow owner. */
export const compositionRequest = z
  .object({
    title: z.string().trim().min(1),
    sources: z.array(z.object({ key: z.string().min(1), suggestionId: z.string().min(1) }).strict()).min(1),
    edges: z.array(
      z
        .object({
          key: z.string().min(1),
          from: z.string().min(1),
          to: z.string().min(1),
          interactionId: contribution.optional(),
          commands: z
            .array(
              z
                .object({
                  commandId: contribution,
                  input: fields,
                  bindings: z.array(z.object({ from: z.string(), to: z.string() }).strict()),
                })
                .strict(),
            )
            .min(1),
        })
        .strict(),
    ),
  })
  .strict()
