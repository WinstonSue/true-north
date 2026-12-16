/** Resolve statement labels against live single-currency accounts before review. */
import { randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AssetBook, BillRow, BillSource, ExpenseTransaction, Fund, FundId } from './types.ts'
import { currencyDigits } from './money.ts'
import { ExpenseInputError } from './validation.ts'

/** Normalize user aliases identically to payment methods.
 * @param label - Statement name or bank card.
 * @returns Comparable name including any card suffix.
 */
export function normalized(label: string): string {
  return label
    .normalize('NFKC')
    .replace(/[\s()*·-]|尾号|储蓄卡|借记卡|银行卡|银行/g, '')
    .toLowerCase()
}
function accountName(method: string, source: BillSource) {
  method = method.replace(/^中国(工商|建设|农业|邮政储蓄)银行(?=储蓄卡|借记卡|信用卡|贷记卡)/, '$1银行')
  if (/储蓄卡|借记卡|花呗|信用卡|贷记卡/.test(method)) {
    const [card, ...extras] = method
      .normalize('NFKC')
      .split('&')
      .map(s => s.trim())
    if (
      card &&
      extras.every(s => /优惠|红包|立减|抵用券/.test(s) && !/信用卡|借记卡|储蓄卡|余额|花呗|零钱|\d{4}/.test(s))
    )
      return card.replace('贷记卡', '信用卡')
  }
  if (/^(?:零钱|微信零钱)$/.test(method)) return '微信零钱'
  if (method === '余额' || method === '账户余额') return source === 'alipay' ? '支付宝余额' : '微信零钱'
  return method
}
function creditLabel(label: string) {
  return label === '花呗' || /^[^&+＋|]*银行信用卡\s*(?:\(|尾号)?\d{4}\)?$/.test(label.normalize('NFKC'))
}
function identifiable(label: string) {
  return (
    label === '蚂蚁财富' ||
    creditLabel(label) ||
    /^(?:支付宝余额|微信零钱|余额宝|零钱通)$/.test(label) ||
    (/银行|储蓄卡|借记卡/.test(label) && /\d{4}/.test(label) && !/信用卡|花呗|组合|[&＆+＋]/.test(label))
  )
}

/**
 * Suggest each missing account once. Only the confirmed subset can be created.
 * @param db - Current ledger reader.
 * @param book - Live balances and transfers.
 * @param rows - Owned preview rows.
 * @param source - Statement provider.
 * @param known - Transactions indexed by their provider identity.
 * @returns Provisional accounts excluded from committed balances.
 */
export async function resolveAccounts(
  db: EntityManager,
  book: AssetBook,
  rows: BillRow[],
  source: BillSource,
  known: Map<string, ExpenseTransaction>,
): Promise<Fund[]> {
  const aliases: { currency: string; label: string; fund: FundId }[] = await db.query('SELECT * FROM expense_alias')
  const mapped = new Map(aliases.map(a => [a.currency + ':' + a.label, a.fund]))
  const proposed = new Map<string, Fund>()
  const provisional = new Set<FundId>()
  const index = new Map<string, Set<FundId>>()
  const byId = new Map(book.funds.map(f => [f.id, f]))
  for (const f of book.funds)
    for (const name of [f.name, f.method, f.institution + f.name]) {
      if (!name || !normalized(name)) continue
      const key = f.currency + ':' + normalized(accountName(name, source))
      const group = index.get(key) ?? new Set<FundId>()
      group.add(f.id)
      index.set(key, group)
    }
  const candidates = new Map<string, typeof book.moves>()
  for (const move of book.moves)
    if (move.destination) {
      const key = [move.origin, move.destination, move.amount].join('|')
      const group = candidates.get(key) ?? []
      group.push(move)
      candidates.set(key, group)
    }
  const incoming = new Map<string, BillRow>()
  const repeated = new Set<string>()
  const returned = new Map<string, number>()
  const receipts = new Map<string, { at: string; description: string }[]>()
  function trackIncome(tx: BillRow['transaction']) {
    if (tx.type !== 'income' || !tx.currency || !tx.transactionDateTime) return
    const key = [tx.currency, tx.amount].join('|')
    const list = receipts.get(key) ?? []
    list.push({ at: tx.transactionDateTime, description: tx.description })
    receipts.set(key, list)
  }
  for (const original of known.values()) {
    if (original.refundOf && original.currency) {
      const minor = Math.round(original.amount * 10 ** currencyDigits(original.currency))
      returned.set(original.refundOf, (returned.get(original.refundOf) ?? 0) + minor)
    }
  }
  if (rows.some(r => r.transferIfOwned)) {
    for (const tx of book.journal ?? known.values()) trackIncome(tx)
    for (const r of rows)
      if (!r.transferIfOwned && !r.internal && r.state === 'ready' && !known.has(r.importKey))
        trackIncome(r.transaction)
  }
  for (const r of rows) {
    if (incoming.has(r.importKey)) repeated.add(r.importKey)
    incoming.set(r.importKey, r)
  }
  const closed = new Map<string, { eligible: boolean; original: number; refunded: number; refunds: BillRow[] }>()
  const counted = new Set<string>()
  function matchesFor(raw: string, code: string) {
    const name = accountName(raw, source)
    const key = code + ':' + normalized(name)
    const alias = mapped.get(code + ':' + normalized(raw)) ?? mapped.get(key)
    return alias ? [alias] : Array.from(index.get(key) ?? [])
  }
  const seen = new Set<string>()
  for (const row of rows.toSorted((a, b) => Number(!!a.refundOf) - Number(!!b.refundOf))) {
    if (row.ignored || row.state === 'invalid' || row.state === 'duplicate') continue
    const tx = row.transaction
    const currency = tx.currency
    if (!currency) continue
    const resolution = { ambiguous: false }
    function find(label: string, code: string) {
      if (!normalized(label)) return
      const matches = matchesFor(label, code)
      label = accountName(label, source)
      const key = code + ':' + normalized(label)
      if (
        matches.length === 1 &&
        matches[0] &&
        byId.has(matches[0]) &&
        !byId.get(matches[0])?.archived &&
        (!creditLabel(label) || byId.get(matches[0])?.kind === 'credit')
      )
        return matches[0]
      if (matches.length) {
        resolution.ambiguous = true
        return
      }
      if (!identifiable(label)) return
      let fund = proposed.get(key)
      if (!fund) {
        fund = {
          id: brandString<FundId>(randomUUID()),
          name: label,
          method: label,
          kind:
            label === '蚂蚁财富'
              ? 'fundAccount'
              : creditLabel(label)
                ? 'credit'
                : /银行|卡/.test(label)
                  ? 'bank'
                  : 'wallet',
          institution: '',
          note: '',
          maturity: '',
          position: book.funds.length + proposed.size,
          currency: code,
          pending: true,
          opening: 0,
          balance: 0,
          since: new Date().toISOString(),
          revision: 1,
          archived: false,
        }
        proposed.set(key, fund)
        provisional.add(fund.id)
      }
      return fund.id
    }
    if (row.transferIfOwned) {
      const names = row.transferIfOwned.split('|').map(s => s.trim())
      const owners = [...new Set(names.flatMap(name => matchesFor(name, currency)))]
      if (owners.length > 1) {
        row.reason = 'ambiguousAccount'
        row.state = 'review'
        continue
      }
      if (owners[0]) {
        row.internal = true
        if (row.accountId) row.destination = row.accountId
        else row.destinationLabel = row.originLabel ?? row.method ?? ''
        delete row.originLabel
        row.accountId = owners[0]
      } else if (
        receipts
          .get([currency, tx.amount].join('|'))
          ?.some(
            entry =>
              entry.at < String(tx.transactionDateTime) &&
              names.some(n => entry.description.includes(n)) &&
              !entry.description.includes('提现'),
          )
      ) {
        row.state = 'review'
        row.reason = 'priorIncome'
      }
    }
    if (row.refundOf) {
      const ref = row.refundOf
      const saved = known.get(ref)
      const pending = incoming.get(ref)
      const original =
        saved ??
        (pending?.state === 'ready' && !pending.internal && !pending.refundOf && !repeated.has(ref)
          ? pending.transaction
          : undefined)
      const merchant = saved ? saved.description.split(' · ')[0] : pending?.counterparty
      const clean = (text: string) => text.normalize('NFKC').replace(/\s/g, '')
      const inferred = !row.original || /^[-/]$/.test(row.original)
      const aliases = row.refundMerchants?.split('|').map(clean)
      const sameMerchant =
        !!merchant &&
        !!row.counterparty &&
        !/^[-/]$/.test(row.counterparty) &&
        clean(merchant) === clean(row.counterparty)
      const sameGroup =
        !!merchant &&
        !!row.counterparty &&
        aliases?.includes(clean(merchant)) &&
        aliases.includes(clean(row.counterparty))
      const product = saved ? saved.description.split(' · ')[1] : pending?.product
      const sameProduct =
        !!product &&
        !/^[-/]$/.test(product) &&
        !!row.product &&
        clean(product) === clean(row.product.replace(/^退款[-－]/, ''))
      const factor = 10 ** currencyDigits(currency)
      const amount = (returned.get(ref) ?? 0) + Math.round(tx.amount * factor)
      if (
        !original ||
        saved?.refundOf ||
        original.type !== 'expense' ||
        original.currency !== currency ||
        !original.transactionDateTime ||
        original.transactionDateTime > String(tx.transactionDateTime) ||
        row.importKey === ref
      ) {
        row.reason =
          !saved && pending?.status === '交易关闭' && pending.direction === '支出' && sameMerchant && sameProduct
            ? 'closedPayment'
            : 'unlinkedRefund'
        if (!saved && pending?.status === '交易关闭' && !repeated.has(ref)) {
          const group = closed.get(ref) ?? {
            eligible: true,
            original: Math.round(pending.transaction.amount * factor),
            refunded: 0,
            refunds: [],
          }
          group.refunds.push(row)
          group.refunded += Math.round(tx.amount * factor)
          closed.set(ref, group)
          if (
            row.reason !== 'closedPayment' ||
            !row.skipClosedRefunds ||
            row.status !== '退款成功' ||
            known.has(row.importKey) ||
            repeated.has(row.importKey) ||
            pending.transaction.currency !== currency ||
            !pending.transaction.transactionDateTime ||
            pending.transaction.transactionDateTime > String(tx.transactionDateTime)
          )
            group.eligible = false
        }
      } else if (inferred && !sameMerchant && !sameGroup) {
        row.reason = 'refundMerchant'
      } else if (inferred && (!sameMerchant || /^\d+(?:_|\*T)/.test(row.externalId)) && !sameProduct) {
        row.reason = 'refundProduct'
      } else if (amount > Math.round(original.amount * factor)) {
        row.reason = 'refundLimit'
      } else {
        tx.type = 'expense'
        tx.category = original.category
        row.state = 'ready'
        row.reason = ''
        const account = saved ? saved.accountId : pending?.accountId
        if (account) row.accountId = account
        if (!known.has(row.importKey) && !counted.has(row.importKey)) {
          returned.set(ref, amount)
          counted.add(row.importKey)
        }
      }
      if (row.state !== 'ready') delete row.refundOf
    }
    if (
      [row.accountId, row.destination].some(
        id =>
          id && !provisional.has(id) && (!byId.has(id) || byId.get(id)?.archived || byId.get(id)?.currency !== currency),
      )
    ) {
      row.state = 'review'
      row.reason = 'missingRuleFund'
      delete row.accountId
      delete row.destination
      continue
    }
    const internal = !!row.internal
    if (
      !row.refundOf &&
      !internal &&
      !row.accountId &&
      !row.originLabel &&
      row.method &&
      !/^(?:-|\/)$/.test(row.method)
    )
      row.originLabel = row.method
    const from = row.accountId || (row.originLabel && find(row.originLabel, currency))
    const to = row.destination || (row.destinationLabel && find(row.destinationLabel, currency))
    const { ambiguous } = resolution
    if (
      row.previous &&
      !internal &&
      !from &&
      !ambiguous &&
      row.previous.accountId &&
      row.previous.currency === currency
    )
      row.accountId = row.previous.accountId
    if (from) row.accountId = from
    if (to) row.destination = to
    if (
      !internal &&
      !row.refundOf &&
      !from &&
      !ambiguous &&
      row.state === 'ready' &&
      /花呗|信用卡|贷记卡/.test(row.method ?? '')
    ) {
      row.state = 'review'
      row.reason = 'creditReview'
    }
    if (ambiguous || (internal && (!from || !to || from === to))) {
      if (ambiguous && row.state === 'review' && !internal) continue
      row.state = 'review'
      row.reason =
        row.reason === 'creditReview'
          ? 'creditReview'
          : ambiguous
            ? 'ambiguousAccount'
            : !from && !to
              ? 'missingEndpoint'
              : !from
                ? 'missingOrigin'
                : !to
                  ? 'missingTarget'
                  : 'sameAccount'
    } else if (internal && from && to) {
      const key = [from, to, tx.amount].join('|')
      const matches =
        candidates.get(key)?.filter(m => Math.abs(Date.parse(m.at) - Date.parse(tx.transactionDateTime ?? '')) < 60000) ??
        []
      if (matches.length === 1 && matches[0]) row.matchingMove = matches[0].id
      const fingerprint = [key, tx.transactionDateTime].join('|')
      if (matches.length || seen.has(fingerprint)) row.similar = true
      seen.add(fingerprint)
    } else if (row.reason === 'special') {
      if (/退款|退回/.test([row.originalType, row.status, row.product].join(''))) row.reason = 'unlinkedRefund'
      else if (/转账/.test([row.originalType, row.product].join(''))) row.reason = 'externalTransfer'
    }
  }
  for (const group of closed.values()) {
    if (!group.eligible || group.original !== group.refunded || group.original <= 0) continue
    for (const row of group.refunds) {
      row.ignored = true
      row.reason = 'fullyReversed'
    }
  }
  return [...proposed.values()]
}

/**
 * Materialize only declared, selected accounts without implicitly changing payment aliases.
 * @param db - Atomic import writer.
 * @param rows - Finalized account choices.
 * @param proposed - Server-issued provisional accounts.
 * @param approved - User-confirmed identities.
 */
export async function commitAccounts(
  db: EntityManager,
  rows: BillRow[],
  proposed: Fund[],
  approved: FundId[],
): Promise<void> {
  const used = new Set(rows.flatMap(r => [r.accountId, r.destination]))
  for (const f of proposed) {
    if (!used.has(f.id)) continue
    if (!approved.includes(f.id)) throw new ExpenseInputError('reviewRequired')
    const existing = await db.query<{ id: string }[]>('SELECT id FROM expense_fund WHERE currency=? AND (method=? OR name=?)', [
      f.currency,
      f.method,
      f.name,
    ])
    if (existing.length) throw new ExpenseInputError('previewExpired')
    await db.query(
      "INSERT INTO expense_fund(id,name,method,kind,institution,note,maturity,position,currency,opening,since,pending,credit,investment) VALUES(?,?,?,?,'','','',?,?,0,?,1,?,?)",
      [
        f.id,
        f.name,
        f.method,
        f.kind === 'credit' || f.kind === 'fundAccount' ? 'custom' : f.kind,
        f.position,
        f.currency,
        f.since,
        Number(f.kind === 'credit'),
        Number(f.kind === 'fundAccount'),
      ],
    )
  }
}
