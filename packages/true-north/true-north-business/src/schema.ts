/** Validation of wire fields, durable snapshots and projection checkpoints. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { BusinessCommandId, BusinessKindId, BusinessProposal, BusinessProposalId, BusinessReceipt } from './types.ts'

/** Lossless form fields validated again by the registered domain kind. */
export const fieldsSchema = z.record(z.string(), z.json())

const failureSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('conflict'), expectedRevision: z.string(), actualRevision: z.string() }).strict(),
  z.object({ status: z.literal('rejected'), code: z.string().min(1) }).strict(),
  z.object({ status: z.literal('notFound') }).strict(),
])

/** Successful domain result stored with the completed suggestion. */
export const receiptSchema: z.ZodType<BusinessReceipt> = z.object({
  status: z.enum(['applied', 'noop']), resource: z.object({ uri: z.string().min(1), revision: z.string().min(1) }).strict(), output: fieldsSchema,
}).strict()

const common = {
  id: z.string().min(1).transform(value => brandString<BusinessProposalId>(value)),
  revision: z.number().int().positive(),
  kind: z.string().min(1).transform(value => brandString<BusinessKindId>(value)),
  title: z.string().trim().min(1), turn: z.number().int().nonnegative(), input: fieldsSchema,
}
const commandIdSchema = z.string().min(1).transform(value => brandString<BusinessCommandId>(value))

/** Complete suggestion snapshots, including phase-specific obligations. */
export const proposalSchema: z.ZodType<BusinessProposal> = z.discriminatedUnion('phase', [
  z.object({ ...common, phase: z.literal('draft'), failure: failureSchema.optional() }).strict(),
  z.object({ ...common, phase: z.literal('committing'), commandId: commandIdSchema,
    pendingReview: z.object({ fromRevision: z.number().int().positive() }).strict().optional(),
  }).strict().refine(value => value.pendingReview === undefined || value.pendingReview.fromRevision === value.revision - 1, {
    path: ['pendingReview', 'fromRevision'], message: 'A pending review must identify the immediately prior revision',
  }),
  z.object({ ...common, phase: z.literal('applied'), commandId: commandIdSchema, receipt: receiptSchema }).strict(),
  z.object({ ...common, phase: z.literal('dismissed') }).strict(),
])

/** Required event generation; unknown or malformed generations fail the owning projection. */
export const changeSchema = z.object({ kind: z.literal('business/proposal'), version: z.literal(1), proposal: proposalSchema }).strict()

/** Current proposals only; no process handles or execution promises cross the wire. */
export const viewSchema = z.object({ proposals: z.record(z.string(), proposalSchema), failure: z.literal('invalid-record').nullable() }).strict()

/** Full deterministic replay checkpoint, including unreported decision sequence numbers. */
export const stateSchema = z.object({
  inheritedEventCount: z.number().int().nonnegative().transform(SessionLogOffset),
  view: viewSchema,
  followups: z.record(z.string(), z.string()),
  pendingStatus: z.record(z.string(), z.number().int().nonnegative()),
}).strict()
