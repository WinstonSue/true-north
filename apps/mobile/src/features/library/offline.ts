/** Explicitly retained Markdown copies. No account, cookie, host path or capture draft is stored. */
import { z } from 'zod'
const copy = z.object({ id: z.string(), title: z.string(), body: z.string(), savedAt: z.number() })
export type OfflineArticle = z.infer<typeof copy>

function store(host: string, mode: IDBTransactionMode, write?: (store: IDBObjectStore) => void) {
  return new Promise<OfflineArticle[]>((resolve, reject) => {
    const open = indexedDB.open('true-north.articles.' + host, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('articles', { keyPath: 'id' })
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('articles', mode)
      const table = tx.objectStore('articles')
      write?.(table)
      const rows = table.getAll()
      tx.oncomplete = () => {
        db.close()
        const parsed = z.array(copy).safeParse(rows.result)
        if (parsed.success) resolve(parsed.data.sort((a, b) => b.savedAt - a.savedAt))
        else reject(parsed.error)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

/** @param host - Paired host identity. @param article - Explicitly selected text or ID to remove. @returns Current offline list. */
export function offlineArticles(host: string, article?: OfflineArticle | string) {
  return store(host, article === undefined ? 'readonly' : 'readwrite', (table) => {
    if (typeof article === 'string') table.delete(article)
    else if (article) table.put(article)
  })
}

/** @param host - Revoked pairing whose local reading copies must be removed. */
export function clearOfflineArticles(host: string): void {
  if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase('true-north.articles.' + host)
  sessionStorage.removeItem('tn.capture.' + host)
}
