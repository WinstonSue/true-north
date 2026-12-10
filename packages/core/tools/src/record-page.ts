/** Complete JSON byte bounds for model-facing record queries. */
import { ToolArgsError } from './schema.ts'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Complete emitted page including pagination and oversized-record omissions. */
export interface RecordPage<Collection extends string> {
  collection: Collection
  total: number
  offset: number
  nextOffset: number | null
  records: JsonValue[]
  omittedIds: string[]
}

/**
 * Fit the complete JSON result within its UTF-8 budget without splitting a record.
 * @param records - Ordered selected records.
 * @param collection - Collection label emitted in the response.
 * @param offset - First selected index.
 * @param limit - Maximum records considered in this page.
 * @param maxBytes - Byte budget including wrappers, pagination and omitted ids.
 * @param domain - User-facing business name for actionable limit failures.
 * @returns bounded page; pagination advances past explicitly omitted oversized records.
 */
export function boundedPage<Collection extends string>(records: { id: string; value: JsonValue }[], collection: Collection, offset: number, limit: number, maxBytes: number, domain: string): RecordPage<Collection> {
  const page: RecordPage<Collection> = { collection, total: records.length, offset, nextOffset: offset < records.length ? offset : null, records: [], omittedIds: [] }
  const fits = (): boolean => Buffer.byteLength(JSON.stringify(page), 'utf8') <= maxBytes
  if (!fits()) throw new ToolArgsError([`The ${domain} output byte limit is too small for pagination metadata.`])
  const end = Math.min(records.length, offset + limit)
  for (let index = offset; index < end; index++) {
    const record = records[index]!
    const previousNext = page.nextOffset
    page.nextOffset = index + 1 < records.length ? index + 1 : null
    page.records.push(record.value)
    if (fits()) continue
    page.records.pop()
    if (page.records.length > 0 || page.omittedIds.length > 0) { page.nextOffset = previousNext; break }
    page.omittedIds.push(record.id)
    if (!fits()) throw new ToolArgsError([`An ${domain} record id exceeds the output byte limit; use the ${domain} page to inspect it.`])
  }
  return page
}
