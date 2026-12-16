/** Maintenance shares the domains' sqlite3 library so closing a connection respects live WAL readers and writers. */
import sqlite3 from 'sqlite3'

/** Open an existing domain database without creating a missing file.
 * @param path - Absolute path under the application's data directory.
 * @returns Awaitable SQL operations on a single maintenance connection.
 */
export async function openMaintenanceDb(path: string): Promise<{
  run(sql: string, ...parameters: (number | string)[]): Promise<number>
  tables(): Promise<Set<string>>
  close(): Promise<void>
}> {
  const connection = await new Promise<sqlite3.Database>((resolve, reject) => {
    const db = new sqlite3.Database(path, sqlite3.OPEN_READWRITE | sqlite3.OPEN_FULLMUTEX, (error) => {
      if (error) reject(error)
      else resolve(db)
    })
  })
  connection.configure('busyTimeout', 5000)
  return {
    run(sql: string, ...parameters: (number | string)[]): Promise<number> {
      return new Promise((resolve, reject) => {
        connection.run(sql, parameters, function (error) {
          if (error) reject(error)
          else resolve(this.changes)
        })
      })
    },
    tables(): Promise<Set<string>> {
      return new Promise((resolve, reject) => {
        connection.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'", (error, rows) => {
          if (error) reject(error)
          else resolve(new Set(rows.map(row => row.name)))
        })
      })
    },
    close(): Promise<void> {
      return new Promise((resolve, reject) => {
        connection.close((error) =>{  if (error) reject(error); else resolve() })
      })
    },
  }
}
