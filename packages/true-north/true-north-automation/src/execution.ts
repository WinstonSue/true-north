/** Execution lifecycle driver, observation settlement, and due-recheck sweep for Automation. */
import type { AutomationDatabase } from './database.ts'
import { AutomationError } from './error.ts'
import { terminal, validateOutput } from './operations.ts'
import type * as T from './types.ts'

/**
 * Check whether an operation status represents in-flight or cancellable execution work.
 * @param status - Persisted operation status.
 * @returns `true` for active execution states (`running`, `waiting_external`, `cancel_pending`, `result_unknown`, `blocked`).
 */
export function isActiveExecutionStatus(status: T.AutomationOperation['status']): boolean {
  return (
    !terminal(status) &&
    status !== 'pending' &&
    status !== 'waiting_answer' &&
    status !== 'waiting_recheck'
  )
}

/**
 * Advance unsubmitted `cancel_pending` operations and fire due `recheck` appointments.
 * @param db - Automation SQLite store.
 * @returns `true` if any record changed state.
 */
export async function sweepAutomationRechecks(db: AutomationDatabase): Promise<boolean> {
  return db.transaction(async (tx) => {
    let changed = false
    for (const operation of await tx.all('operation'))
      if (
        operation.status === 'cancel_pending' &&
        operation.execution === null &&
        operation.executionStatus === 'configuration_blocked'
      ) {
        await tx.put('operation', operation.id, {
          ...operation,
          status: 'cancelled',
          waitingReason: null,
          updatedAt: new Date().toISOString(),
        })
        changed = true
      }
    for (const review of await tx.all('recheck'))
      if (review.status === 'pending' && Date.parse(review.at) <= Date.now()) {
        const operation = await tx.get('operation', review.operationId)
        await tx.put('recheck', review.id, { ...review, status: 'fired' })
        if (operation?.status === 'waiting_recheck') {
          await tx.put('operation', operation.id, {
            ...operation,
            status: 'pending',
            waitingReason: null,
            nextCheckAt: null,
          })
          changed = true
        }
      }
    return changed
  })
}

async function settleObservedOperation(
  db: AutomationDatabase,
  operation: T.AutomationOperation,
  observed: Awaited<ReturnType<T.AutomationExecutor['observe']>>,
  signal: AbortSignal,
  assertBounded: (value: object) => void,
): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await tx.get('operation', operation.id)
    if (!current || signal.aborted || current.attempt !== operation.attempt) return
    if (!isActiveExecutionStatus(current.status)) return
    const now = new Date().toISOString()
    if (observed.status === 'completed') {
      assertBounded(observed)
      validateOutput(current.rule.outputSchema, observed.output)
      const waitingReason =
        current.status === 'cancel_pending' ? 'Execution finished before cancellation was confirmed.' : null
      await tx.put('operation', current.id, {
        ...current,
        status: 'completed',
        output: observed.output,
        summary: observed.summary,
        executionStatus: 'completed',
        waitingReason,
        updatedAt: now,
      })
      return
    }
    if (observed.status === 'pending') {
      if (current.status === 'cancel_pending') return
      const nextStatus = current.rule.action.kind === 'assistant' ? 'running' : 'waiting_external'
      await tx.put('operation', current.id, {
        ...current,
        status: nextStatus,
        waitingReason: observed.reason ?? null,
      })
      return
    }
    const nextStatus =
      observed.status === 'unknown'
        ? current.status === 'cancel_pending'
          ? 'cancel_pending'
          : 'result_unknown'
        : observed.status
    await tx.put('operation', current.id, {
      ...current,
      status: nextStatus,
      executionStatus: observed.status,
      problem: observed.reason,
      updatedAt: now,
    })
  })
}

async function settleFailedOperation(
  db: AutomationDatabase,
  operation: T.AutomationOperation,
  error: unknown,
): Promise<void> {
  const isConfigBlocked = error instanceof AutomationError && error.code === 'AUTOMATION_CONFIGURATION'
  const problem = error instanceof Error ? error.message : String(error)
  await db.transaction(async (tx) => {
    const current = await tx.get('operation', operation.id)
    if (!current || current.attempt !== operation.attempt || !isActiveExecutionStatus(current.status)) return
    const nextStatus =
      current.status === 'cancel_pending' ? 'cancel_pending' : isConfigBlocked ? 'blocked' : 'result_unknown'
    await tx.put('operation', current.id, {
      ...current,
      status: nextStatus,
      executionStatus: isConfigBlocked ? 'configuration_blocked' : 'unknown',
      problem,
      updatedAt: new Date().toISOString(),
    })
  })
}

/**
 * Drive one admitted operation through submission, optional cancellation, observation, and settlement.
 * @param db - Automation SQLite store.
 * @param original - Candidate operation selected by the driver loop.
 * @param executor - Registered provider for the rule's action kind.
 * @param signal - Combined service and executor lifetime signal.
 * @param assertBounded - Byte-limit guard applied to completed outputs.
 * @param onChanged - Post-commit change broadcast callback.
 */
export async function executeAutomationOperation(
  db: AutomationDatabase,
  original: T.AutomationOperation,
  executor: T.AutomationExecutor,
  signal: AbortSignal,
  assertBounded: (value: object) => void,
  onChanged: () => void,
): Promise<void> {
  let operation = original
  try {
    if (operation.status !== 'cancel_pending' && (operation.status === 'pending' || !operation.execution)) {
      const admitted = await db.transaction(async (tx) => {
        const current = await tx.get('operation', operation.id)
        if (!current || terminal(current.status) || current.status === 'cancel_pending' || signal.aborted) return null
        const running: T.AutomationOperation = {
          ...current,
          status: 'running',
          executionStatus: 'starting',
          attempt: current.status === 'pending' ? current.attempt + 1 : current.attempt,
          updatedAt: new Date().toISOString(),
          problem: null,
        }
        await tx.put('operation', running.id, running)
        return running
      })
      if (!admitted) return
      operation = admitted
      signal.throwIfAborted()
      const execution = await executor.submit(operation, signal)
      await db.transaction(async (tx) => {
        const current = await tx.get('operation', operation.id)
        if (!current || terminal(current.status)) return
        await tx.put('operation', current.id, { ...current, execution, executionStatus: 'running' })
      })
      onChanged()
    }
    const current = await db.transaction(tx => tx.get('operation', operation.id))
    if (!current) return
    operation = current
    if (!isActiveExecutionStatus(operation.status)) return
    signal.throwIfAborted()
    if (operation.status === 'cancel_pending') {
      if (!operation.execution) return
      if (executor.cancel) await executor.cancel(operation, signal)
    }
    const observed = await executor.observe(operation, signal)
    signal.throwIfAborted()
    await settleObservedOperation(db, operation, observed, signal, assertBounded)
    onChanged()
  } catch (error) {
    if (signal.aborted) return
    await settleFailedOperation(db, operation, error)
    onChanged()
  }
}
