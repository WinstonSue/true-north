/** Personal Alipay and WeChat CSV/XLSX parsing; no ledger writes occur here. */
import { activeRules, classifyBill } from './bill-rules.ts'
import type { BillRule } from './types.ts'
import { parse } from 'csv-parse/sync'
import iconv from 'iconv-lite'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { brandString } from '@deepseek-ai/dsh-brand'
import { normalizeCurrency, validateAmount } from './money.ts'
import type { BillImportInput, BillRow, BillRowId } from './types.ts'

/** Deployment-owned bounds inherited from the original personal-statement importer. */
export interface BillParseLimits {
  rules?: BillRule[]
  originalCurrencies?: Map<string, string | null>
  currency?: string
  maxFileBytes: number
  maxRows: number
  maxRecordSize: number
}

const aliases = {
  date: ['交易时间', '交易创建时间', '创建时间'],
  direction: ['收/支', '收支', '收支类型'],
  currency: ['币种', '货币', '交易币种', 'Currency'],
  settlement: ['结算币种', '入账币种'],
  paid: ['结算金额', '入账金额'],
  original: ['原交易订单号', '原交易号', '原交易单号', '原订单号'],
  amount: ['金额(元)', '金额（元）', '金额', '交易金额'],
  id: ['交易订单号', '交易单号', '支付宝交易号', '交易号'],
  status: ['当前状态', '交易状态'],
  counterparty: ['交易对方', '对方名称'],
  product: ['商品', '商品名称', '商品说明', '交易名称'],
  kind: ['交易类型', '交易分类'],
  method: ['收/付款方式', '支付方式', '收付款方式', '付款方式'],
  note: ['备注'],
} as const

const clean = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean' && typeof value !== 'bigint')
    throw billError('content')
  return String(value)
    .replace(/^\uFEFF/, '')
    .trim()
}
const header = (value: unknown): string => clean(value).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')')
const indexOfHeader = (row: unknown[], names: readonly string[]): number =>
  row.findIndex(cell => names.some(name => header(cell) === header(name)))

function billError(
  reason: 'source' | 'size' | 'format' | 'header' | 'empty' | 'rows' | 'content',
  cause?: unknown,
): RemoteError<'expense/import'> {
  return new RemoteError(
    'expense/import',
    `Bill import failed: ${reason}`,
    { reason },
    cause === undefined ? undefined : { cause },
  )
}

function parseDate(text: string): string {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text)
  if (!match) throw new Error('Invalid statement timestamp')
  const [, year, month, day, hour, minute, second = '00'] = match
  if (!year || !month || !day || !hour || !minute) throw new Error('Invalid statement timestamp')
  const datePart = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  const timePart = `${hour.padStart(2, '0')}:${minute}:${second}`
  const date = new Date(`${datePart}T${timePart}+08:00`)
  if (
    !Number.isFinite(date.getTime()) ||
    new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 19) !== `${datePart}T${timePart}`
  )
    throw new Error('Invalid statement timestamp')
  return date.toISOString()
}

const MAX_XLSX_ENTRIES = 1000
const MAX_XLSX_EXPANSION_RATIO = 5
const MAX_XLSX_UNCOMPRESSED_CAP_BYTES = 100 * 1024 * 1024

function assertBoundedXlsxArchive(bytes: Buffer, maxFileBytes: number): void {
  const maxUncompressed = Math.min(maxFileBytes * MAX_XLSX_EXPANSION_RATIO, MAX_XLSX_UNCOMPRESSED_CAP_BYTES)
  // Locate the ZIP End of Central Directory record (signature 0x06054b50) within the trailing 65,557 bytes.
  const searchStart = Math.max(0, bytes.byteLength - 65_557)
  let eocdOffset = -1
  for (let offset = bytes.byteLength - 22; offset >= searchStart; offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) {
      eocdOffset = offset
      break
    }
  }
  if (eocdOffset < 0) throw billError('content')
  const entryCount = bytes.readUInt16LE(eocdOffset + 10)
  const cdSize = bytes.readUInt32LE(eocdOffset + 12)
  const cdOffset = bytes.readUInt32LE(eocdOffset + 16)
  if (
    entryCount === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    entryCount > MAX_XLSX_ENTRIES ||
    cdOffset + cdSize > eocdOffset
  ) {
    throw billError('content')
  }
  let cursor = cdOffset
  let totalUncompressed = 0
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > cdOffset + cdSize || bytes.readUInt32LE(cursor) !== 0x02014b50) throw billError('content')
    const uncompressedSize = bytes.readUInt32LE(cursor + 24)
    const nameLen = bytes.readUInt16LE(cursor + 28)
    const extraLen = bytes.readUInt16LE(cursor + 30)
    const commentLen = bytes.readUInt16LE(cursor + 32)
    if (uncompressedSize === 0xffffffff) throw billError('content')
    totalUncompressed += uncompressedSize
    if (totalUncompressed > maxUncompressed) throw billError('size')
    cursor += 46 + nameLen + extraLen + commentLen
  }
}

/**
 * Parse a bounded personal statement with mixed CSV line endings, while retaining special and invalid rows for review.
 * @param input - Explicit source, filename and native binary file field.
 * @param limits - File, row and CSV-record bounds.
 * @returns detached parsed rows with exact provider transaction identities and China-time instants.
 */
export async function parseBill(input: BillImportInput, limits: BillParseLimits): Promise<BillRow[]> {
  if (!['alipay', 'wechat'].includes(input.source)) throw billError('source')
  if (!input.bytes.byteLength || input.bytes.byteLength > limits.maxFileBytes) throw billError('size')
  const bytes = Buffer.from(input.bytes)
  let rows: unknown[][]
  if (/\.csv$/i.test(input.fileName)) {
    let content: string
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch (_error) {
      content = iconv.decode(bytes, 'gb18030')
    }
    try {
      rows = parse(content, {
        bom: true,
        record_delimiter: ['\r\n', '\n', '\r'],
        relax_column_count: true,
        skip_empty_lines: true,
        max_record_size: limits.maxRecordSize,
        to: limits.maxRows + 1000,
      })
    } catch (error) {
      throw billError('content', error)
    }
  } else if (/\.xlsx$/i.test(input.fileName)) {
    assertBoundedXlsxArchive(bytes, limits.maxFileBytes)
    const { default: ExcelJS } = await import('exceljs')
    const workbook = new ExcelJS.Workbook()
    try {
      await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    } catch (error) {
      throw billError('content', error)
    }
    rows = []
    for (const sheet of workbook.worksheets)
      sheet.eachRow((row) => {
        if (rows.length >= limits.maxRows + 1000) throw billError('rows')
        const values: unknown[] = []
        row.eachCell({ includeEmpty: true }, (cell, column) => {
          const value = cell.value
          values[column - 1] =
            value instanceof Date
              ? value.toISOString().slice(0, 19).replace('T', ' ')
              : typeof value === 'number' && !Number.isSafeInteger(value) && Math.abs(value) >= 1e15
                ? '__unsafe_number__'
                : cell.text
        })
        rows.push(values)
      })
  } else throw billError('format')
  const isHeading = (row: unknown[]): boolean =>
    (indexOfHeader(row, aliases.amount) >= 0 || indexOfHeader(row, aliases.paid) >= 0) &&
    (['date', 'direction', 'id', 'status'] as const).every(key => indexOfHeader(row, aliases[key]) >= 0)
  const headerRow = rows.findIndex(isHeading)
  const heading = rows[headerRow]
  if (!heading) throw billError('header')
  const columns = Object.fromEntries(
    Object.entries(aliases).map(([key, names]) => [key, indexOfHeader(heading, names)]),
  )
  const rules = activeRules(limits.rules ?? [])
  const result: BillRow[] = []
  for (const [index, row] of rows.entries()) {
    if (index <= headerRow) continue
    const read = (key: keyof typeof aliases): string => clean(row[columns[key] ?? -1])
    if (!row.some(cell => clean(cell)) || /^[-=]+$|^共\d|^合计|^导出|^统计/.test(clean(row[0])) || isHeading(row))
      continue
    const direction = read('direction'),
      status = read('status'),
      kind = read('kind'),
      product = read('product')
    const externalId = read('id')
      .replace(/^[\t'`]+/, '')
      .trim()
    const type = direction === '收入' ? 'income' : 'expense'
    let state: BillRow['state'] = 'ready',
      reason: BillRow['reason'] = '',
      amount = 0,
      date = ''
    const paid = read('paid'),
      settlement = read('settlement')
    const raw = (paid || read('amount')).trim()
    const unit = raw.match(/^[A-Za-z]{3}|[A-Za-z]{3}$/)?.[0]?.toUpperCase()
    const label = (
      settlement ||
      read('currency') ||
      unit ||
      limits.originalCurrencies?.get(input.source + ':' + externalId) ||
      limits.currency ||
      'CNY'
    ).toUpperCase()
    let currency = 'CNY'
    try {
      const names: Record<string, string> = {
        人民币: 'CNY',
        美元: 'USD',
        港币: 'HKD',
        日元: 'JPY',
        欧元: 'EUR',
        英镑: 'GBP',
      }
      currency = normalizeCurrency(names[label] ?? label) ?? 'CNY'
      if (
        (unit && unit !== currency) ||
        (!!paid !== !!settlement && (!read('currency') || read('currency') !== settlement)) ||
        (/[$€£]/.test(raw) && !settlement && !read('currency') && !unit)
      ) {
        state = 'invalid'
        reason = 'unclearCurrency'
      }
      const text = raw.replace(/^[A-Za-z]{3}|[A-Za-z]{3}$/g, '').replace(/[¥￥$€£,\s]/g, '')
      if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error('Invalid statement amount')
      amount = validateAmount(Math.abs(Number(text)), currency)
      date = parseDate(read('date'))
    } catch (_error) {
      state = 'invalid'
      reason = 'invalidValue'
    }
    if (
      !externalId ||
      ['/', '-', '__unsafe_number__'].includes(externalId) ||
      /^\d+(\.\d+)?e[+-]?\d+$/i.test(externalId)
    ) {
      state = 'invalid'
      reason = 'missingId'
    }
    if (
      /失败|未成功|不成功|关闭|取消|未支付|未到账|未完成|未退款|未入账|待付款|等待|处理中|退款中|待处理|已撤销/.test(
        status,
      )
    ) {
      state = 'invalid'
      reason = 'unsuccessful'
    }
    if (state !== 'invalid' && date && Date.parse(date) > Date.now()) {
      state = 'invalid'
      reason = 'futureEntry'
    }
    const counterparty = read('counterparty')
    const method = read('method')
    const original = read('original')
      .replace(/^[\t'`]+/, '')
      .trim()
    const category = type === 'income' ? 'other_income' : 'other_expense'
    const parsedRow: BillRow = {
      direction,
      product,
      explicitCurrency: !!(unit || settlement || read('currency')),
      ...(method ? { method } : {}),
      note: read('note'),
      original,
      rowId: brandString<BillRowId>(String(index + 1)),
      externalId,
      importKey: `${input.source}:${externalId}`,
      state,
      reason,
      counterparty,
      originalType: kind || direction,
      status,
      transaction: {
        type,
        amount,
        currency,
        category,
        tags: [input.source],
        description: [counterparty, product, read('note')]
          .filter(part => part && part !== '/')
          .join(' · ')
          .slice(0, 255),
        transactionDateTime: date,
      },
    }
    classifyBill(parsedRow, input.source, rules)
    result.push(parsedRow)
    if (result.length > limits.maxRows) throw billError('rows')
  }
  if (!result.length) throw billError('empty')
  return result
}
