/** Atomic ledger facts and strict decoding of their pending persisted rows. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { eventSchema } from './database.ts'
import type { TransactionRow } from './database.ts'
import type { ExpenseCommandId, ExpenseDomainEvent, ExpenseEventId, TransactionId } from './types.ts'

const event = z
  .object({
    sequence: z.number().int().positive(),
    id: z.string().min(1),
    commandId: z.string().min(1),
    kind: z.enum(['transactionBooked', 'transactionUpdated', 'transactionDeleted']),
    transactionId: z.string().min(1),
    revision: z.number().int().positive(),
    title: z.string(),
    occurredAt: z.iso.datetime({ offset: true }),
  })
  .strict()

function identity(
  commandId: ExpenseCommandId,
  kind: ExpenseDomainEvent['kind'],
  id: TransactionId,
  revision: number,
): ExpenseEventId {
  return brandString<ExpenseEventId>(
    createHash('sha256')
      .update(JSON.stringify([commandId, kind, id, revision]))
      .digest('hex'),
  )
}

/**
 * Save one immutable fact in the caller's ledger transaction.
 * @param manager - Writer shared with the business mutation and receipt.
 * @param commandId - Exact admitted command identity.
 * @param kind - Transaction change represented by the committed fact.
 * @param row - Resulting transaction fields, including the new revision.
 */
export async function recordExpenseEvent(
  manager: EntityManager,
  commandId: ExpenseCommandId,
  kind: ExpenseDomainEvent['kind'],
  row: TransactionRow,
): Promise<void> {
  await manager
    .getRepository(eventSchema)
    .insert({
      id: identity(commandId, kind, row.id, row.revision),
      commandId,
      kind,
      transactionId: row.id,
      revision: row.revision,
      title: row.description,
      occurredAt: new Date().toISOString(),
    })
}

/**
 * Validate a persisted row before delivering it outside the ledger.
 * @param value - Pending database row.
 * @returns detached immutable event fields, without the private queue sequence.
 * @throws If the stored values or deterministic identity are inconsistent.
 */
export function decodeExpenseEvent(value: unknown): ExpenseDomainEvent {
  const row = event.parse(value)
  const commandId = brandString<ExpenseCommandId>(row.commandId),
    transactionId = brandString<TransactionId>(row.transactionId)
  const id = identity(commandId, row.kind, transactionId, row.revision)
  if (id !== row.id) throw new Error('Stored expense event identity does not match its fields')
  return {
    id,
    commandId,
    kind: row.kind,
    transactionId,
    revision: row.revision,
    title: row.title,
    occurredAt: row.occurredAt,
  }
}
