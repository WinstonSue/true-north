/** Reviewed bookmark values accepted by the suggestion kind and model tool. */
import { z } from 'zod'

/** URL suggestions remain JSON fields until explicit human confirmation. */
export const bookmarkInput = z
  .object({
    title: z.string().trim().min(1).max(255),
    url: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => {
        try {
          return ['http:', 'https:'].includes(new URL(value).protocol)
        } catch (_error) {
          return false
        }
      }, 'Choose an HTTP or HTTPS URL.'),
    note: z.string().optional(),
    tags: z.array(z.string()).optional(),
    folderId: z.string().optional(),
  })
  .strict()
