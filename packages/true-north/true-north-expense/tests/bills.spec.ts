/** Original personal-statement classifications, encoding and preview authority. */
import ExcelJS from 'exceljs'
import iconv from 'iconv-lite'
import { expect, it } from 'vitest'
import { parseBill } from '../src/bill-parser.ts'
import { BillPreviews } from '../src/bill-previews.ts'
import { currencyTotals, normalizeCurrency, validateAmount } from '../src/money.ts'
import { budgetSpent, statementMonthOf } from '../src/calendar.ts'

const limits = { maxFileBytes: 20 * 1024 * 1024, maxRows: 20000, maxRecordSize: 1024 * 1024 }
const header = ['交易时间', '交易类型', '交易对方', '商品说明', '收/支', '金额(元)', '当前状态', '交易订单号']
const csv = [
  header.join(','),
  '2026-10-01 12:00:00,餐饮,"商家,门店",午餐,支出,12.30,交易成功,2026100100000000001',
].join('\n')

it('preserves quoted CSV fields, long provider ids, CNY precision and China-time instants', async () => {
  const rows = await parseBill({ source: 'alipay', fileName: 'bill.csv', bytes: Buffer.from(csv) }, limits)
  expect(rows[0]).toMatchObject({
    state: 'ready',
    externalId: '2026100100000000001',
    counterparty: '商家,门店',
    transaction: {
      type: 'expense',
      amount: 12.3,
      currency: 'CNY',
      category: 'dining',
      transactionDateTime: '2026-10-01T04:00:00.000Z',
    },
  })
})

it('supports GB18030 statements and XLSX without loading an Excel parser for CSV', async () => {
  const encoded = await parseBill(
    { source: 'wechat', fileName: 'bill.csv', bytes: iconv.encode(csv, 'gb18030') },
    limits,
  )
  expect(encoded[0]?.importKey).toBe('wechat:2026100100000000001')
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('账单')
  sheet.addRow(header)
  sheet.addRow([
    new Date('2026-10-01T12:00:00.000Z'),
    '餐饮',
    '商家',
    '午餐',
    '支出',
    12.3,
    '支付成功',
    'long-text-id-2026100100000000001',
  ])
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
  const parsed = await parseBill({ source: 'wechat', fileName: 'bill.xlsx', bytes }, limits)
  expect(parsed[0]).toMatchObject({
    state: 'ready',
    externalId: 'long-text-id-2026100100000000001',
    transaction: { amount: 12.3, transactionDateTime: '2026-10-01T04:00:00.000Z' },
  })
})

it('keeps refunds and transfers for explicit review and prevents unsuccessful or malformed entries', async () => {
  const content = [
    header.join(','),
    '2026-10-01 12:00:00,退款,商家,退款,收入,12.30,退款成功,refund',
    '2026-10-01 12:00:00,转账,朋友,转账,支出,12.30,已转账,transfer',
    '2026-10-01 12:00:00,餐饮,商家,午餐,支出,12.30,交易关闭,closed',
    '2026-02-30 12:00:00,餐饮,商家,午餐,支出,12.30,交易成功,bad-date',
    '2026-10-01 12:00:00,餐饮,商家,午餐,支出,0.001,交易成功,bad-amount',
    '2026-10-01 12:00:00,餐饮,商家,午餐,支出,12.30,交易成功,1.234e+21',
  ].join('\n')
  const rows = await parseBill({ source: 'alipay', fileName: 'bill.csv', bytes: Buffer.from(content) }, limits)
  expect(rows.map(row => [row.state, row.reason])).toEqual([
    ['review', 'unlinkedRefund'],
    ['review', 'externalTransfer'],
    ['invalid', 'unsuccessful'],
    ['invalid', 'invalidValue'],
    ['invalid', 'invalidValue'],
    ['invalid', 'missingId'],
  ])
})

it('reports file, row, format and header limits before a preview can be retained', async () => {
  const input = { source: 'alipay' as const, fileName: 'bill.csv', bytes: Buffer.from(csv) }
  await expect(parseBill(input, { ...limits, maxFileBytes: 1 })).rejects.toMatchObject({
    code: 'expense/import',
    details: { reason: 'size' },
  })
  await expect(
    parseBill({ ...input, bytes: Buffer.from(csv + '\n' + csv.split('\n')[1]!) }, { ...limits, maxRows: 1 }),
  ).rejects.toMatchObject({ code: 'expense/import', details: { reason: 'rows' } })
  await expect(parseBill({ ...input, fileName: 'bill.zip' }, limits)).rejects.toMatchObject({
    details: { reason: 'format' },
  })
  await expect(parseBill({ ...input, bytes: Buffer.from('not,a,statement') }, limits)).rejects.toMatchObject({
    details: { reason: 'header' },
  })
})

it('owns preview values, evicts at capacity and expires them using the configured lifetime', async () => {
  let now = 0
  const previews = new BillPreviews({ maxPreviews: 2, previewTtlMs: 100 }, () => now)
  const rows = await parseBill({ source: 'alipay', fileName: 'bill.csv', bytes: Buffer.from(csv) }, limits)
  const first = previews.create(structuredClone(rows), new Set(), 'alipay')
  first.rows[0]!.transaction.amount = 999
  const selection = { previewId: first.previewId, selectedRowIds: [first.rows[0]!.rowId] }
  expect(previews.select(selection).rows[0]?.transaction.amount).toBe(12.3)
  previews.create(structuredClone(rows), new Set(), 'alipay')
  const latest = previews.create(structuredClone(rows), new Set(), 'alipay')
  expect(() => previews.select(selection)).toThrow(
    expect.objectContaining({ code: 'EXPENSE_INVALID_INPUT', reason: 'previewExpired' }),
  )
  now = 100
  expect(() => previews.select({ previewId: latest.previewId, selectedRowIds: [latest.rows[0]!.rowId] })).toThrow(
    expect.objectContaining({ reason: 'previewExpired' }),
  )
})

it('uses exact currency totals and inclusive Shanghai budget windows', () => {
  expect(normalizeCurrency('usd')).toBe('USD')
  expect(normalizeCurrency(null)).toBeNull()
  expect(() => validateAmount(0.001, 'CNY')).toThrow(expect.objectContaining({ reason: 'invalidAmount' }))
  expect(() => validateAmount(1.2, 'JPY')).toThrow(expect.objectContaining({ reason: 'invalidAmount' }))
  expect(
    currencyTotals([
      { currency: 'CNY', type: 'expense', amount: 0.1 },
      { currency: 'CNY', type: 'expense', amount: 0.2 },
    ])[0]?.expense,
  ).toBe(0.3)
  const budget = {
    category: 'dining',
    currency: 'CNY',
    startDate: '2026-10-01',
    endDate: '2026-10-01',
    period: 'monthly' as const,
  }
  const rows = ['2026-09-30T16:15:00.000Z', '2026-10-01T15:59:59.000Z', '2026-10-01T16:00:00.000Z'].map(
    (transactionDateTime, index) => ({
      category: 'dining',
      currency: 'CNY',
      type: 'expense' as const,
      amount: index + 1,
      transactionDateTime,
    }),
  )
  expect(budgetSpent(budget, rows)).toBe(3)
  expect(statementMonthOf(new Date('2026-10-30T16:00:00.000Z'))).toBe('2026-10')
  expect(statementMonthOf(new Date('2026-10-29T16:00:00.000Z'))).toBe('2026-09')
})

it.each(['utf8', 'gb18030'])('reads mixed line endings in %s Alipay exports', async (codec) => {
  const content =
    '支付宝交易记录明细查询\r\n共2笔记录\r\n' +
    [
      header.join(','),
      '2024-01-01 10:00:00,餐饮,商家,"早餐,\n咖啡",支出,12.30,交易成功,2024010100000000001\t',
      '2024-01-02 10:00:00,餐饮,商家,午餐,支出,20,交易成功,second',
    ].join('\n')
  const rows = await parseBill({ source: 'alipay', fileName: 'bill.csv', bytes: iconv.encode(content, codec) }, limits)
  expect(rows.map(row => row.externalId)).toEqual(['2024010100000000001', 'second'])
  expect(rows[0]?.transaction.description).toContain('早餐,\n咖啡')
})

it('retains date labels in product text while skipping repeated headings and totals', async () => {
  const content = [
    csv,
    header.join(','),
    '2024-01-02 10:00:00,购物,商家,交易时间,支出,20,交易成功,second',
    '合计2笔',
  ].join('\n')
  const rows = await parseBill({ source: 'alipay', fileName: 'bill.csv', bytes: Buffer.from(content) }, limits)
  expect(rows.map(row => row.externalId)).toEqual(['2026100100000000001', 'second'])
})

it('distinguishes savings withdrawals, merchant top-ups, interest and currency-specific settlement precision', async () => {
  const lines = [
    [...header, '收/付款方式', '币种'].join(','),
    '2024-12-31 19:28:58,投资理财,余额宝,余额宝-转出至银行卡,不计收支,10000,交易成功,out,浦发银行储蓄卡(4687),CNY',
    '2024-12-31 19:28:58,充值,移动,手机话费充值,支出,12.30,交易成功,mobile,,USD',
    '2024-12-31 19:28:58,投资理财,余额宝,余额宝收益,收入,3.01,交易成功,interest,,CNY',
    '2024-12-31 19:28:58,购物,商家,商品,支出,12.30,交易成功,japan,,JPY',
    '2024-12-31 19:28:58,购物,商家,商品,支出,1.123,交易成功,kw,,KWD',
  ]
  const rows = await parseBill({ source: 'alipay', fileName: 'test.csv', bytes: Buffer.from(lines.join('\n')) }, limits)
  expect(rows).toMatchObject([
    { state: 'ready', originLabel: '余额宝', destinationLabel: '浦发银行储蓄卡(4687)' },
    { state: 'ready', transaction: { category: 'utilities', currency: 'USD' } },
    { state: 'ready', transaction: { category: 'investment', type: 'income' } },
    { state: 'invalid' },
    { state: 'ready', transaction: { currency: 'KWD', amount: 1.123 } },
  ])
})
