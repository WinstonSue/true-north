/** Complete ledger suggestion fields retained by the confirmation log. */
import { z } from 'zod'

/** A draft can await currency selection; confirmation enforces an explicit code. */
export const transactionInput = z.object({
  accountId: z.uuid().optional(),
  title: z.string().trim().min(1), amount: z.number().positive(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/u).nullable().default(null),
  transactionType: z.enum(['income', 'expense']), category: z.string().trim().min(1),
  occurredAt: z.iso.datetime({ offset: true }), note: z.string().default(''), tags: z.array(z.string().trim().min(1)).default([]),
}).strict()
