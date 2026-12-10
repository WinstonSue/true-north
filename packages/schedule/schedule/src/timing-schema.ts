/** Strict wire and durable selectors for content-free scheduled execution. */
import { z } from 'zod'

const clock = z.object({ time: z.string(), time_zone: z.string() }).strict()
/** Each timing kind admits exactly its normal selector. */
export const timingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('after'), after_seconds: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('at'), at: z.union([z.string(), z.object({ date: z.string(), time: z.string(), time_zone: z.string() }).strict()]) }).strict(),
  z.object({ kind: z.literal('every'), every_seconds: z.number().int().min(60) }).strict(),
  z.object({ kind: z.literal('daily'), daily: clock }).strict(),
  z.object({ kind: z.literal('weekly'), weekly: clock.extend({ weekdays: z.array(z.number().int()) }).strict() }).strict(),
  z.object({ kind: z.literal('cron'), cron: z.object({ expression: z.string(), time_zone: z.string() }).strict() }).strict(),
  z.object({ kind: z.literal('rrule'), rrule: z.string() }).strict(),
])
