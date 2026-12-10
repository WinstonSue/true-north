/** Shared complete-result bounds retain records or report their omission explicitly. */
import { expect, it } from 'vitest'
import { boundedPage } from '../src/record-page.ts'
import type { RecordPage } from '../src/record-page.ts'

it('paginates multibyte records without losing records and accepts the exact output size', () => {
  const records = Array.from({ length: 5 }, (_, id) => ({ id: String(id), value: { title: '午餐'.repeat(20) } }))
  const found = []
  let offset: number | null = 0
  while (offset !== null) {
    const page: RecordPage<'transactions'> = boundedPage(records, 'transactions', offset, 5, 300, 'expense')
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(300)
    expect(page.omittedIds).toEqual([])
    found.push(...page.records)
    offset = page.nextOffset
  }
  expect(found).toEqual(records.map(row => row.value))
  const full = boundedPage(records, 'transactions', 0, 1, 300, 'expense')
  expect(boundedPage(records, 'transactions', 0, 1, Buffer.byteLength(JSON.stringify(full)), 'expense')).toEqual(full)
})

it('reports oversized records, stops at page capacity and refuses an unrepresentable id', () => {
  const records = [{ id: 'large', value: '午餐'.repeat(100) }, { id: 'small', value: 'tea' }]
  const first = boundedPage(records, 'transactions', 0, 2, 150, 'expense')
  expect(first).toMatchObject({ records: ['tea'], omittedIds: ['large'], nextOffset: null })
  expect(boundedPage(records, 'transactions', 2, 2, 150, 'expense')).toMatchObject({ records: [], omittedIds: [], nextOffset: null })
  expect(() => boundedPage(records, 'transactions', 0, 1, 1, 'expense')).toThrow('too small for pagination metadata')
  expect(() => boundedPage([{ id: '午餐'.repeat(100), value: 'huge'.repeat(100) }], 'transactions', 0, 1, 150, 'expense')).toThrow('record id exceeds the output byte limit')
})
