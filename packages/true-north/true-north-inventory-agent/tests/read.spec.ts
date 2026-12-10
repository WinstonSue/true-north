/** Complete-result byte limits include pagination, multibyte names and omissions. */
import { expect, it } from 'vitest'
import { inventoryPage } from '../src/read.ts'

it('bounds UTF-8 pages and resumes without silently losing a record', () => {
  const records = Array.from({ length: 8 }, (_, i) => ({ id: String(i), value: { id: String(i), name: '滤芯'.repeat(20) } }))
  let offset = 0
  const found: unknown[] = []
  do {
    const page = inventoryPage(records, 'items', offset, 8, 400)
    expect(Buffer.byteLength(JSON.stringify(page), 'utf8')).toBeLessThanOrEqual(400)
    expect(page.omittedIds).toEqual([])
    found.push(...page.records)
    offset = page.nextOffset ?? records.length
  } while (offset < records.length)
  expect(found).toEqual(records.map(row => row.value))
})

it('accepts an exact complete-result budget and reports oversized records explicitly', () => {
  const small = [{ id: 'small', value: { name: '滤芯' } }]
  const full = inventoryPage(small, 'items', 0, 1, 1000)
  const exactBytes = Buffer.byteLength(JSON.stringify(full), 'utf8')
  expect(inventoryPage(small, 'items', 0, 1, exactBytes)).toEqual(full)
  const oversized = inventoryPage([{ id: 'large', value: '滤芯'.repeat(100) }], 'items', 0, 1, 150)
  expect(oversized).toMatchObject({ records: [], omittedIds: ['large'], nextOffset: null })
  expect(() => inventoryPage(small, 'items', 0, 1, 1)).toThrow('too small')
})
