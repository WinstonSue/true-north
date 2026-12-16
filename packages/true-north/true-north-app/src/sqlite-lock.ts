/** Cordis-owned per-path async serializer preventing libuv threadpool deadlock on shared SQLite files. */
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

/** Per-database-file write serializer owned by one Cordis context. */
export interface SqlitePathSerializer {
  /**
   * Run one SQLite initialization or write unit serially for `databasePath`.
   * @param databasePath - Absolute SQLite file path to serialize against.
   * @param work - Short SQLite open or transaction callback.
   * @returns result produced by `work`.
   */
  serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}

/** Plugin name registered in Cordis. */
export const name = 'true-north-sqlite-lock'

/**
 * Provide a Cordis-owned per-path SQLite serializer so multiple domain services sharing
 * `true-north.sqlite` never exhaust Node's libuv threadpool inside `sqlite3` `busy_timeout`.
 * @param ctx - Owning Cordis context.
 */
export function apply(ctx: Context): void {
  const queues = new Map<string, Promise<void>>()
  const lock: SqlitePathSerializer = {
    serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> {
      const key = resolve(databasePath)
      const tail = queues.get(key) ?? Promise.resolve()
      const next = tail.then(work, work)
      const settled = next.then(
        () => {
          if (queues.get(key) === settled) queues.delete(key)
        },
        () => {
          if (queues.get(key) === settled) queues.delete(key)
        },
      )
      queues.set(key, settled)
      return next
    },
  }
  ctx.provide('trueNorthSqliteLock', lock)
}

/** Cordis plugin that serializes SQLite operations by database path. */
export default { name, apply }
