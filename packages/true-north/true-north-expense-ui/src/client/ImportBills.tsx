/** Human review of server-owned statement rows before an idempotent import. */
import type { ExpenseLocaleKey } from './locales.ts'
import { personalGroup } from './review.ts'
import { useEffect, useRef, useState } from 'react'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import { Button, Checkbox, DesignSelect, InlineNotice, Input, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { BillRow, Fund, ExpenseCommand, TransactionType } from '@deepseek-ai/dsh-true-north-expense/types'
import type { ExpenseActions } from './types.ts'
import type { BillReview, BillReviewActions } from './store.ts'
import { CategoryField } from './Fields.tsx'
import { RuleEditor, suggestedRule } from './Rules.tsx'
import type { BillRule, BillRules, BillPreviewRequest } from '@deepseek-ai/dsh-true-north-expense/types'
import { categoryLabel, money } from './format.ts'
import css from './ExpensePage.module.css'

type Props = Pick<ExpenseActions, 'execute' | 'preview'> &
  Pick<PropsLocale<'trueNorthExpense'>, 't'> & {
    settings?: BillRules | undefined
    funds?: Fund[]
    locale: string
    options: { id: string; type: TransactionType }[]
    maxFileBytes: number | undefined
    state: BillReview
    actions: BillReviewActions
  }

/**
 * Keep review choices until replacement succeeds and submit only reviewed server row identities.
 * @param props - Native actions, ledger categories and localized form reasonKeys.
 * @returns a review page retaining the exact submission after an unconfirmed result.
 */
export function ImportBills({
  settings,
  funds = [],
  execute,
  preview,
  t,
  locale,
  options,
  maxFileBytes,
  state,
  actions,
}: Props) {
  const { source, bundle, selected, overrides, page, busy, pending, error } = state
  const [newSource, chooseSource] = useState(source)
  const [query, search] = useState('')
  const [accountFilter, filterAccount] = useState('')
  const [active, focusRow] = useState<string>()
  const [panel, showPanel] = useState(true)
  const [editing, editBatch] = useState(false)
  const [editIds, mark] = useState<string[]>([])
  const [groupedView, groupByPerson] = useState(false)
  const [updated, showUpdated] = useState(false)
  const [dialog, ask] = useState<{ titleKey: ExpenseLocaleKey; body: ExpenseLocaleKey; action: () => void }>()
  const [replacing, replace] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const [file, setFile] = useState<File>()
  const [batchType, setBatchType] = useState<TransactionType>('expense')
  const [batchCategory, setBatchCategory] = useState('')
  const [batchFund, setBatchFund] = useState('')
  const [filter, setFilter] = useState('allRows')
  const [draft, editRule] = useState<BillRule>()
  const [temporary, keep] = useState<BillRule | undefined>(bundle?.input?.temporary)
  const modeUsed = bundle?.input?.history
  const [reason, filterReason] = useState('')
  const [fromDate, start] = useState('')
  const [toDate, end] = useState('')
  const [oldFund, byFund] = useState('')
  const [oldRule, byRule] = useState('')
  const rules = new Map(
    [...(settings?.defaults ?? []), ...(settings?.edits ?? []), ...(temporary ? [temporary] : [])].map(r => [r.id, r]),
  )
  const history = bundle?.value.history
  const proposed = bundle?.value.proposed ?? []
  const available = [...funds, ...proposed].filter(f => !f.archived)
  const label = (f: Fund) =>
    [f.name, f.institution, f.kind === 'credit' ? t('credit') : '', f.currency].filter(Boolean).join(' · ')
  const unassigned = { value: '', label: t('unassigned') }
  const fundOptions = [
    unassigned,
    ...available.map(f => ({ value: f.id, label: label(f) })),
  ]
  function resetFilters() {
    setFilter('allRows')
    filterReason('')
    filterAccount('')
    search('')
    focusRow(undefined)
    mark([])
    setPage(1)
  }
  const setSelected = actions.billSelect
  const setOverrides = actions.billOverrides
  const setPage = actions.billPage
  const setBusy = actions.billBusy
  const setError = actions.billError
  const locked = busy || pending !== undefined
  function leave(after?: () => void) {
    if (locked) return
    const action = () => {
      actions.closeImport()
      after?.()
    }
    if (bundle) ask({ titleKey: 'leaveImport', body: 'leaveHelp', action })
    else action()
  }
  const close = () =>{  leave() }
  useEffect(() => {
    if (!bundle) return
    const handle = (e: MouseEvent) => {
      if (e.defaultPrevented || !(e.target instanceof Element)) return
      const target = e.target.closest<HTMLElement>('nav button, nav a')
      if (
        !target ||
        target.closest('[data-bill-page]') ||
        !target.closest('[data-sidebar-scrollport], [data-shortcut-modal="sidebar"]')
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (!locked) leave(() => setTimeout(() =>{  target.click() }, 0))
    }
    document.addEventListener('click', handle, true)
    return () =>{  document.removeEventListener('click', handle, true) }
  })
  const request = async (mode?: 'scan' | 'file'): Promise<BillPreviewRequest> => {
    const fund = funds.find(f => f.id === oldFund)
    const rule = [...rules.values()].find(r => r.id === oldRule)
    return {
      source: newSource,
      ...(mode
        ? {
          history: mode,
          from: fromDate,
          to: toDate,
          ...(fund ? { fund: fund.id } : {}),
          ...(rule ? { rule: rule.id } : {}),
        }
        : {}),
      fileName: mode === 'scan' || !file ? t('historyScan') : file.name,
      data: mode === 'scan' || !file ? '' : bytesToBase64(new Uint8Array(await file.arrayBuffer())),
    }
  }
  const parse = async (mode?: 'scan' | 'file', once?: BillRule, refresh = false): Promise<void> => {
    if (locked) return
    const prior = refresh ? bundle?.input : undefined
    if (!prior && mode !== 'scan' && (!file?.size || (maxFileBytes !== undefined && file.size > maxFileBytes))) {
      setError('importSize')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const input = { ...(prior ?? (await request(mode))) }
      delete input.temporary
      if (once) input.temporary = once
      const result = await preview(input)
      if (!result.ok) {
        if (result.error.code === 'expense/import') {
          switch (result.error.details.reason) {
            case 'source':
              setError('importSource')
              break
            case 'size':
              setError('importSize')
              break
            case 'format':
              setError('importFormat')
              break
            case 'header':
              setError('importHeader')
              break
            case 'empty':
              setError('importEmpty')
              break
            case 'rows':
              setError('importRows')
              break
            case 'content':
              setError('importContent')
              break
            default:
              assertNever(result.error.details.reason)
          }
        } else setError('importContent')
        return
      }
      actions.billBundle({ fileName: input.fileName, source: input.source, input, value: result.value }, refresh)
      if (!refresh) {
        resetFilters()
        editBatch(false)
        groupByPerson(false)
      } else if (accountFilter && proposed.some(f => f.id === accountFilter)) filterAccount('')
      keep(once)
      showUpdated(refresh)
      replace(false)
      setFile(undefined)
    } catch (_error) {
      setError('importContent')
    } finally {
      setBusy(false)
    }
  }
  function previewFile(mode?: 'scan' | 'file') {
    if (!bundle) void parse(mode)
    else ask({ titleKey: 'replaceImport', body: 'replaceHelp', action: () => void parse(mode) })
  }
  useEffect(() => {
    if (!bundle?.input || locked || draft || replacing || dialog || error) return
    const ms = Date.parse(bundle.value.expiresAt) - Date.now()
    const timer = setTimeout(() => void parse(modeUsed, temporary, true), Math.min(2147483647, Math.max(1000, ms)))
    return () =>{  clearTimeout(timer) }
  }, [bundle, locked, draft, replacing, dialog, error, temporary, modeUsed])
  const submit = async (): Promise<void> => {
    if (!bundle || busy) return
    if (!pending && bundle.input && (error === 'previewExpired' || Date.parse(bundle.value.expiresAt) <= Date.now())) {
      await parse(modeUsed, temporary, true)
      return
    }
    const submission = pending ?? {
      id: state.commandId,
      command: {
        kind: 'importBill',
        input: {
          previewId: bundle.value.previewId,
          selectedRowIds: selected,
          overrides,
          ...(createFunds.length ? { createFunds } : {}),
          ...(history ? { corrections: true } : {}),
        },
      } satisfies ExpenseCommand,
    }
    actions.billBegin(submission)
    try {
      const result = await execute(submission.command, submission.id)
      if (!result.ok) {
        actions.billUncertain(submission.id)
        return
      }
      actions.billSettled(submission.id, result.value)
    } catch (_error) {
      actions.billUncertain(submission.id)
    }
  }

  const rows = bundle?.value.rows ?? []
  const selectedIds = new Set(selected)
  const batchRows = rows.filter(
    row => selectedIds.has(row.rowId) && (row.state === 'ready' || row.state === 'review'),
  )
  const batchCategoryAvailable = options.some(option => option.id === batchCategory && option.type === batchType)
  const byId = new Map(available.map(f => [f.id, f]))
  const used = new Set(batchRows.flatMap(row => [overrides[row.rowId]?.accountId, overrides[row.rowId]?.destination]))
  const missing = proposed.filter(f => used.has(f.id))
  const createFunds = missing.map(f => f.id)
  const originals = new Map(
    rows.filter(r => r.state === 'ready' && !r.internal && !r.refundOf).map(r => [r.importKey, r] as const),
  )
  function originalIssue(row: BillRow) {
    const peer = row.refundOf && originals.get(row.refundOf)
    if (!peer) return
    if (!selectedIds.has(peer.rowId)) return 'selectOriginal'
    const edit = overrides[peer.rowId]
    if (
      edit?.destination ||
      (edit?.accountId ?? null) !== (row.accountId ?? null) ||
      (edit?.type && edit.type !== 'expense') ||
      (edit?.category && edit.category !== row.transaction.category)
    )
      return 'restoreOriginal'
  }
  function status(row: BillRow) {
    if (row.state === 'invalid' || row.state === 'duplicate') return row.state
    if (row.ignored) return 'ignored'
    if (originalIssue(row)) return 'review'
    const edit = overrides[row.rowId]
    const from = edit?.accountId && byId.get(edit.accountId)
    const to = edit?.destination && byId.get(edit.destination)
    if ((edit?.accountId && !from) || (edit?.destination && !to)) return 'review'
    if (row.similar && !edit?.link && !selectedIds.has(row.rowId)) return 'review'
    if (row.linkedRefunds && (to || (edit?.type && edit.type !== 'expense'))) return 'review'
    if (to) return from && to !== from ? 'ready' : 'review'
    if ((row.internal || row.destinationLabel) && !edit?.regular) return 'review'
    if (row.previous && row.state === 'review' && edit?.type && !edit.category) return 'review'
    if (row.previous)
      return (from && from.id !== row.previous.accountId) ||
        row.previous.currency !== row.transaction.currency ||
        (edit?.type ?? row.transaction.type) !== row.previous.type ||
        (edit?.category ?? row.transaction.category) !== row.previous.category ||
        JSON.stringify(row.transaction.tags) !== JSON.stringify(row.previous.tags)
        ? 'ready'
        : row.state === 'ready'
          ? 'unchanged'
          : 'review'
    if (
      (row.reason === 'ambiguousAccount' || row.reason === 'creditReview') &&
      from &&
      row.direction &&
      ['收入', '支出'].includes(row.direction)
    )
      return 'ready'
    if (edit?.regular || row.state === 'review') return edit?.category && edit.type ? 'ready' : 'review'
    return 'ready'
  }

  const buckets = ['allRows', 'ready', 'review', 'transfer', 'duplicate', 'invalid', 'ignored', 'unchanged'] as const
  const matches = (row: BillRow, key: string) =>
    key === 'allRows' ||
    (key === 'transfer'
      ? !!overrides[row.rowId]?.destination && row.state !== 'duplicate' && row.state !== 'invalid'
      : status(row) === key)
  const reasons = new Map<BillRow['reason'], number>()
  for (const r of rows) if (r.reason && status(r) === 'review') reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1)
  const term = query.trim().toLowerCase()
  const visible = rows.filter((row) => {
    const edit = overrides[row.rowId]
    return (
      matches(row, filter) &&
      (!reason || row.reason === reason) &&
      (!accountFilter || edit?.accountId === accountFilter || edit?.destination === accountFilter) &&
      (!term ||
        [row.transaction.description, row.externalId, row.product, row.counterparty, row.method, row.note]
          .join(' ')
          .toLowerCase()
          .includes(term))
    )
  })
  const similar = new Map<string, BillRow[]>()
  for (const row of visible) {
    const key = personalGroup(row)
    if (key) {
      const group = similar.get(key) ?? []
      group.push(row)
      similar.set(key, group)
    }
  }
  const editable = (r: BillRow) => !r.ignored && !r.refundOf && (r.state === 'review' || r.state === 'ready')
  const editSet = new Set(editIds)
  const editRows = visible.filter(row => editSet.has(row.rowId) && editable(row))
  const selectedCurrencies = new Set(editRows.map(r => r.transaction.currency))

  function clearScope() {
    setPage(1)
    mark([])
    focusRow(undefined)
  }
  function toggle(row: BillRow, checked: boolean) {
    if (editing) mark(checked ? [...editIds, row.rowId] : editIds.filter(id => id !== row.rowId))
    else setSelected(checked ? [...selected, row.rowId] : selected.filter(id => id !== row.rowId))
  }
  function applyGroup(row: BillRow, group: BillRow[]) {
    const value = overrides[row.rowId]
    if (!value) return
    const next = { ...overrides }
    for (const r of group) next[r.rowId] = { ...value, link: false }
    setOverrides(next)
    focusRow(undefined)
  }
  if (filter === 'allRows' && bundle?.value.proposed)
    visible.sort(
      (a, b) =>
        Number((b.state === 'review' && !b.ignored) || !!b.similar) -
        Number((a.state === 'review' && !a.ignored) || !!a.similar),
    )
  const ordered = groupedView ? [...similar.values()].flat().concat(visible.filter(r => !personalGroup(r))) : visible
  const pages = Math.max(1, Math.ceil(ordered.length / 50))
  const current = Math.min(page, pages)
  const shown = ordered.slice((current - 1) * 50, current * 50)
  const detail = active ? rows.find(r => r.rowId === active) : undefined
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [current, filter, reason, query, accountFilter])
  useEffect(() => {
    if (!detail || draft || dialog) return
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !(e.target instanceof Element && e.target.closest('[role="combobox"][aria-expanded="true"]'))
      )
        focusRow(undefined)
    }
    document.addEventListener('keydown', escape)
    return () =>{  document.removeEventListener('keydown', escape) }
  }, [detail, draft, dialog])
  const impact = new Map<Fund, bigint>()
  const covered = new Set<Fund>()
  const scales = new Map(
    available.map(f => [
      f,
      10 **
        (new Intl.NumberFormat('en', { style: 'currency', currency: f.currency }).resolvedOptions()
          .maximumFractionDigits ?? 2),
    ]),
  )
  function scale(fund: Fund) {
    const value = scales.get(fund)
    if (value === undefined) throw new Error('Missing currency scale')
    return value
  }
  function post(f: Fund | undefined, at: string, amount: number) {
    if (!f || f.pending) return
    if (at <= (f.confirmedAt ?? f.since)) {
      covered.add(f)
      return
    }
    impact.set(f, (impact.get(f) ?? 0n) + BigInt(Math.round(amount * scale(f))))
  }
  for (const row of batchRows) {
    const edit = overrides[row.rowId]
    const from = edit?.accountId ? byId.get(edit.accountId) : undefined
    const to = edit?.destination ? byId.get(edit.destination) : undefined
    const at = row.transaction.transactionDateTime
    if (!at || status(row) !== 'ready') continue
    const old = row.previous
    if (old?.accountId) post(byId.get(old.accountId), at, old.type === 'expense' ? old.amount : -old.amount)
    for (const refund of row.linkedRefunds ?? []) {
      if (refund.accountId) post(byId.get(refund.accountId), refund.transactionDateTime, -refund.amount)
      post(from, refund.transactionDateTime, refund.amount)
    }
    if (edit?.link) continue
    const type = edit?.type ?? row.transaction.type
    post(from, at, to || (type === 'expense' && !row.refundOf) ? -row.transaction.amount : row.transaction.amount)
    post(to, at, row.transaction.amount)
  }
  const changes = new Map<
    string,
    { currency: string | null; category: string; type: TransactionType; minor: bigint; factor: number }
  >()
  const factors = new Map<string | null, number>()
  function change(currency: string | null, type: TransactionType, category: string, amount: number) {
    const key = JSON.stringify([currency, type, category])
    const factor =
      factors.get(currency) ??
      (currency
        ? 10 **
          (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2)
        : 100)
    factors.set(currency, factor)
    changes.set(key, {
      currency,
      type,
      category,
      factor,
      minor: (changes.get(key)?.minor ?? 0n) + BigInt(Math.round(amount * factor)),
    })
  }
  if (history)
    for (const row of batchRows) {
      if (!row.previous || status(row) !== 'ready') continue
      const edit = overrides[row.rowId]
      const old = row.previous
      change(old.currency, old.type, old.category, -old.amount)
      for (const refund of row.linkedRefunds ?? []) {
        change(refund.currency, 'expense', refund.category, refund.amount)
        change(refund.currency, 'expense', edit?.category ?? row.transaction.category, -refund.amount)
      }
      if (!edit?.destination)
        change(
          row.transaction.currency ?? null,
          edit?.type ?? row.transaction.type,
          edit?.category ?? row.transaction.category,
          row.transaction.amount,
        )
    }
  const deficit = [...impact].some(
    ([f, value]) => f.kind !== 'credit' && value + BigInt(Math.round(Math.max(0, f.balance) * scale(f))) < 0n,
  )
  const unresolved = batchRows.find(r => status(r) !== 'ready')
  const grouped = new Map<
    string,
    { name: string; currency: string; items: { row: BillRow; field: 'accountId' | 'destination' }[] }
  >()
  for (const row of visible) {
    if (
      row.ignored ||
      row.state === 'invalid' ||
      row.state === 'duplicate' ||
      row.refundOf ||
      !row.transaction.currency
    )
      continue
    const currency = row.transaction.currency
    for (const [field, name] of [
      ['accountId', row.originLabel],
      ['destination', row.destinationLabel],
    ] as const) {
      if (!name) continue
      const key = currency + ':' + name
      const entry = grouped.get(key) ?? { name, currency, items: [] }
      entry.items.push({ row, field })
      grouped.set(key, entry)
    }
  }
  const groups = [...grouped.entries()].filter(
    ([, group]) => group.items.length > 1 || group.items.some(i => i.row.reason === 'ambiguousAccount'),
  )
  if (draft && settings)
    return (
      <Modal
        open
        title={t('rules')}
        closeLabel={t('close')}
        onClose={() =>{  editRule(undefined) }}
        className={css.importDialog ?? ''}
        contentClassName={css.dialogContent ?? ''}
      >
        <RuleEditor
          {...{ settings, funds, options, execute, preview, t }}
          initial={draft}
          close={() =>{  editRule(undefined) }}
          sample={async () => bundle?.input ?? request(modeUsed)}
          once={(rule) => {
            editRule(undefined)
            void parse(modeUsed, rule, true)
          }}
          done={() => {
            editRule(undefined)
            void parse(modeUsed, undefined, true)
          }}
        />
      </Modal>
    )
  function renderDetail(row: BillRow) {
    const matches = similar.get(personalGroup(row) ?? '') ?? []
    const peers = matches.includes(row) ? matches : [row, ...matches]
    const override = overrides[row.rowId] ?? {}
    const effective = status(row)
    const issue = originalIssue(row)
    const choices = available.filter(f => f.currency === row.transaction.currency)
    const from = override.accountId && byId.get(override.accountId)
    const to = override.destination && byId.get(override.destination)
    const description = from && to ? from.name + ' → ' + to.name : row.transaction.description
    const type = override.type ?? (row.state === 'ready' ? row.transaction.type : undefined)
    const category = override.category ?? (row.state === 'ready' ? row.transaction.category : '')

    return (
      <aside className={css.billAside} aria-label={t('billDetail')} data-bill-detail>
        <div className={css.billHeading}>
          <strong>{t('billDetail')}</strong>
          <Button size="sm" variant="outline" onClick={() =>{  focusRow(undefined) }}>
            {t('close')}
          </Button>
        </div>
        {!row.ignored && (row.state === 'review' || row.state === 'ready') && (
          <Checkbox
            className={css.ruleToggle}
            label={t('chooseImport')}
            disabled={locked || (effective === 'unchanged' && !selectedIds.has(row.rowId))}
            checked={selectedIds.has(row.rowId)}
            onChange={(v) =>{  setSelected(v ? [...selected, row.rowId] : selected.filter(id => id !== row.rowId)) }}
          />
        )}
        <div className={css.importRowInfo}>
          <p>
            {description} · {money(row.transaction.amount, row.transaction.currency ?? null, locale)}
          </p>
          <p className={css.help}>
            {row.transaction.transactionDateTime &&
              new Date(row.transaction.transactionDateTime).toLocaleString(locale)}{' '}
            {from && !to ? ' · ' + from.name : ''}
          </p>
          <p>
            <Tag
              tone={
                effective === 'ready'
                  ? 'success'
                  : effective === 'review'
                    ? 'warning'
                    : effective === 'invalid'
                      ? 'danger'
                      : 'neutral'
              }
            >
              {t(effective)}
            </Tag>
            {to && ' · ' + t(to.kind === 'credit' ? 'repay' : 'transfer')}
            {!to && !row.refundOf && type && category && ' · ' + t(type) + ' · ' + categoryLabel(category, t)}
            {row.refundOf && ' · ' + t('refund')}
            {issue && ' · ' + t(issue)}
            {row.refundOf && !issue && (
              <span className={css.help}>
                {' '}
                · {t('originalPayment')} {row.refundOf.slice(source.length + 1)}
              </span>
            )}
            {effective !== 'ready' &&
              (!row.ignored || row.reason === 'fullyReversed') &&
              row.reason &&
              row.reason !== 'duplicate' &&
              ' · ' + t(row.reason === 'special' && !row.matched?.length ? 'ruleUnknown' : row.reason)}
          </p>
          {!!row.matched?.length && settings && (
            <div className={css.actions}>
              <span className={css.help}>{t('ruleMatched')}</span>
              {row.matched.map((id) => {
                const r = rules.get(id)
                return r ? (
                  <Button key={id} size="sm" variant="outline" disabled={locked} onClick={() =>{  editRule(r) }}>
                    {r.name}
                  </Button>
                ) : null
              })}
            </div>
          )}
          {row.previous && (
            <p>
              {t('before')} · {t(row.previous.type)} · {categoryLabel(row.previous.category, t)} ·{' '}
              {money(row.previous.amount, row.previous.currency, locale)} ·{' '}
              {row.previous.accountId ? byId.get(row.previous.accountId)?.name : t('unassigned')}
              <br />
              {t('after')} ·{' '}
              {to
                ? t('transfer')
                : t(type ?? row.previous.type) + ' · ' + categoryLabel(category || row.previous.category, t)}{' '}
              · {from ? from.name : t('unassigned')}
              {to && row.previous.type === 'expense' && (
                <>
                  <br />
                  {t('budgetImpact')} · {money(-row.previous.amount, row.previous.currency, locale)}
                </>
              )}
            </p>
          )}
          {row.linkedRefunds && (
            <p>
              {t('linkedRefunds')} · {row.linkedRefunds.length}
            </p>
          )}
          {row.similar && <p>{t('possibleDuplicate')}</p>}
          {row.matchingMove && row.accountId === override.accountId && row.destination === override.destination && (
            <Checkbox
              label={t('linkMove')}
              disabled={locked}
              checked={!!override.link}
              onChange={(link) => {
                setOverrides({ ...overrides, [row.rowId]: { ...override, link } })
                if (link && !selectedIds.has(row.rowId)) setSelected([...selected, row.rowId])
              }}
            />
          )}
          {!row.ignored && (row.state === 'review' || row.state === 'ready') && (
            <details open>
              <summary>{t('expand')}</summary>
              <p className={css.help}>
                {[row.transaction.description, row.method, row.status, row.externalId].filter(Boolean).join(' · ')}
              </p>
              {choices.length > 0 && !row.refundOf && (
                <div className={css.pair}>
                  <label>
                    {t('fund')}
                    <DesignSelect
                      disabled={locked}
                      value={override.accountId ?? ''}
                      options={[unassigned, ...choices.map(f => ({ value: f.id, label: label(f) }))]}
                      onChange={(id) => {
                        const next = {
                          ...override,
                          accountId: available.find(f => f.id === id)?.id ?? null,
                        }
                        delete next.link
                        setOverrides({ ...overrides, [row.rowId]: next })
                      }}
                    />
                  </label>
                  {override.accountId && (
                    <label>
                      {t('destination')}
                      <DesignSelect
                        disabled={locked}
                        value={override.destination ?? ''}
                        options={[
                          { value: '', label: t('regular') },
                          ...choices
                            .filter(f => f.id !== override.accountId)
                            .map(f => ({ value: f.id, label: label(f) })),
                        ]}
                        onChange={(id) => {
                          const next = { ...override }
                          const target = available.find(f => f.id === id)
                          delete next.link
                          if (target) {
                            next.destination = target.id
                            delete next.regular
                          } else {
                            delete next.destination
                            next.regular = true
                            next.type = row.transaction.type
                            next.category = row.transaction.category
                          }
                          setOverrides({ ...overrides, [row.rowId]: next })
                        }}
                      />
                    </label>
                  )}
                </div>
              )}
              {!override.destination && !row.refundOf && (
                <fieldset disabled={locked}>
                  <div className={css.pair}>
                    <label>
                      {t('type')}
                      <DesignSelect
                        aria-label={t('type')}
                        disabled={locked}
                        value={type ?? ''}
                        options={[
                          ...(row.state === 'review' ? [{ value: '', label: t('chooseClassification') }] : []),
                          { value: 'income', label: t('income') },
                          { value: 'expense', label: t('expense') },
                        ]}
                        onChange={(next) => {
                          const nextType = next === 'income' ? 'income' : next === 'expense' ? 'expense' : undefined
                          setOverrides({
                            ...overrides,
                            [row.rowId]: nextType
                              ? {
                                ...override,
                                type: nextType,
                                ...(row.state === 'ready'
                                  ? { category: nextType === 'income' ? 'other_income' : 'other_expense' }
                                  : {}),
                              }
                              : { accountId: override.accountId ?? null },
                          })
                        }}
                      />
                    </label>
                    <CategoryField
                      value={category}
                      options={options.filter(option => option.type === type)}
                      disabled={locked}
                      t={t}
                      onChange={(category) => {
                        setOverrides({ ...overrides, [row.rowId]: { ...override, category } })
                      }}
                    />
                  </div>
                </fieldset>
              )}
              {settings && !row.refundOf && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked || (!override.destination && (!type || !category))}
                  onClick={() => {
                    const modified = {
                      ...row,
                      transaction: {
                        ...row.transaction,
                        type: type ?? row.transaction.type,
                        category: category || row.transaction.category,
                      },
                    }
                    delete modified.destination
                    delete modified.accountId
                    if (override.accountId) modified.accountId = override.accountId
                    if (override.destination) modified.destination = override.destination
                    editRule(suggestedRule(modified, source, funds))
                  }}
                >
                  {t('ruleSave')}
                </Button>
              )}
              {peers.length > 1 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    locked || effective !== 'ready' || (!override.destination && (!override.type || !override.category))
                  }
                  onClick={() =>{
                    ask({ titleKey: 'batchEdit', body: 'groupConfirm', action: () =>{  applyGroup(row, peers) } }) }
                  }
                >
                  {t('groupApply', { count: peers.length })}
                </Button>
              )}
            </details>
          )}
        </div>
      </aside>
    )
  }
  return (
    <section className={css.import} aria-label={t('importBills')} data-bill-page>
      <header className={css.billHeading}>
        <Button size="sm" variant="outline" disabled={locked} onClick={close}>
          {t('backLedger')}
        </Button>
        <strong>{t('importBills')}</strong>
        {bundle && (
          <>
            <span className={css.billFile} title={bundle.fileName}>
              {t(source)} · {bundle.fileName}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={locked}
              onClick={() => {
                replace(!replacing)
                chooseSource(source)
                setFile(undefined)
                setError(undefined)
              }}
            >
              {t(replacing ? 'keepReview' : 'changeFile')}
            </Button>
          </>
        )}
      </header>
      {(!bundle || replacing) && (
        <div className={css.billFileForm}>
          <fieldset disabled={locked}>
            <label>
              {t('source')}
              <DesignSelect
                aria-label={t('source')}
                disabled={locked}
                value={newSource}
                options={[
                  { value: 'alipay', label: t('alipay') },
                  { value: 'wechat', label: t('wechat') },
                ]}
                onChange={(next) => {
                  chooseSource(next === 'wechat' ? 'wechat' : 'alipay')
                  setError(undefined)
                }}
              />
            </label>
            <label>
              {t('chooseFile')}
              <Input
                type="file"
                accept=".csv,.xlsx"
                onChange={(event) => {
                  setError(undefined)
                  setFile(event.target.files?.[0])
                }}
              />
            </label>
            <p className={css.help}>{t('fileHelp')}</p>
            <Button
              variant="outline"
              disabled={!file}
              onClick={() => {
                previewFile()
              }}
            >
              {t('previewBill')}
            </Button>
            {settings && (
              <details>
                <summary>{t('ruleHistory')}</summary>
                <div className={css.form}>
                  <div className={css.pair}>
                    <label>
                      {t('from')}
                      <Input type="date" value={fromDate} onChange={(e) =>{  start(e.target.value) }} />
                    </label>
                    <label>
                      {t('to')}
                      <Input type="date" value={toDate} onChange={(e) =>{  end(e.target.value) }} />
                    </label>
                  </div>
                  <DesignSelect
                    aria-label={t('fund')}
                    value={oldFund}
                    onChange={byFund}
                    options={[
                      { value: '', label: t('allFunds') },
                      ...funds.map(f => ({ value: f.id, label: label(f) })),
                    ]}
                  />
                  <DesignSelect
                    showSearch
                    aria-label={t('ruleSelect')}
                    value={oldRule}
                    onChange={byRule}
                    options={[
                      { value: '', label: t('allRows') },
                      ...[...rules.values()].map(r => ({ value: r.id, label: r.name })),
                    ]}
                  />
                </div>
              </details>
            )}
            <div className={css.actions}>
              <Button size="sm" variant="outline" disabled={locked} onClick={() =>{  previewFile('scan') }}>
                {t('historyScan')}
              </Button>
              <Button size="sm" variant="outline" disabled={!file || locked} onClick={() =>{  previewFile('file') }}>
                {t('historyFile')}
              </Button>
            </div>
          </fieldset>
        </div>
      )}
      {bundle && !replacing && (
        <>
          <div className={css.billControls}>
            <div className={css.actions}>
              {buckets
                .filter(k => (k !== 'ignored' || rows.some(r => r.ignored)) && (k !== 'unchanged' || history))
                .map(key => (
                  <Button
                    key={key}
                    size="sm"
                    variant={filter === key ? 'primary' : 'outline'}
                    onClick={() => {
                      filterReason('')
                      setFilter(key)
                      clearScope()
                    }}
                  >
                    {t(key)} · {rows.filter(row => matches(row, key)).length}
                  </Button>
                ))}
            </div>
            <div className={css.billFilters}>
              <div className={css.searchBill}>
                <Input
                  type="search"
                  value={query}
                  aria-label={t('billSearch')}
                  placeholder={t('billSearch')}
                  onChange={(e) => {
                    search(e.target.value)
                    clearScope()
                  }}
                />
              </div>
              {available.length > 0 && (
                <DesignSelect
                  aria-label={t('allFunds')}
                  value={accountFilter}
                  options={[{ value: '', label: t('allFunds') }, ...fundOptions.slice(1)]}
                  onChange={(id) => {
                    filterAccount(id)
                    clearScope()
                  }}
                />
              )}
              {(reasons.size > 0 || reason) && (
                <DesignSelect
                  aria-label={t('ruleGroup')}
                  value={reason}
                  onChange={(v) => {
                    filterReason(v)
                    setFilter('review')
                    clearScope()
                  }}
                  options={[
                    { value: '', label: t('ruleGroup') },
                    ...[...reasons]
                      .sort((a, b) => b[1] - a[1])
                      .flatMap(([r, n]) => (r ? [{ value: r, label: t(r) + ' · ' + String(n) }] : [])),
                  ]}
                />
              )}

              <Button
                size="sm"
                variant={editing ? 'primary' : 'outline'}
                disabled={locked}
                onClick={() => {
                  editBatch(!editing)
                  showPanel(true)
                  mark([])
                  focusRow(undefined)
                }}
              >
                {t(editing ? 'finishEditing' : 'batchEdit')}
              </Button>
              {editing && (!panel || detail) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    focusRow(undefined)
                    showPanel(true)
                  }}
                >
                  {t('editCount', { count: editRows.length })}
                </Button>
              )}
              {similar.size > 0 && (
                <Button
                  size="sm"
                  variant={groupedView ? 'primary' : 'outline'}
                  onClick={() => {
                    groupByPerson(!groupedView)
                    clearScope()
                  }}
                >
                  {t('groupReview')} · {similar.size}
                </Button>
              )}
            </div>
          </div>
          <div className={css.billWork}>
            <div className={css.importRows} ref={list} aria-busy={busy}>
              <div className={css.billHead}>
                <span>{t(editing ? 'batchEdit' : 'chooseImport')}</span>
                <span>{t('date')}</span>
                <span>{t('billDetail')}</span>
                <span>{t('fund')}</span>
                <span>{t('category')}</span>
                <span>{t('amount')}</span>
                <span>{t('status')}</span>
              </div>
              {!shown.length && <p className={css.help}>{t(history && !rows.length ? 'noHistory' : 'noResults')}</p>}
              {shown.map((row, index) => {
                const change = overrides[row.rowId]
                const from = change?.accountId && byId.get(change.accountId)
                const to = change?.destination && byId.get(change.destination)
                const state = status(row)
                const checked = editing ? editSet.has(row.rowId) : selectedIds.has(row.rowId)
                const disabled =
                  locked ||
                  (editing
                    ? !editable(row)
                    : row.ignored ||
                      row.state === 'invalid' ||
                      row.state === 'duplicate' ||
                      (state === 'unchanged' && !checked))
                const issue = originalIssue(row)
                const name = from && to ? from.name + ' → ' + to.name : row.transaction.description
                const group = similar.get(personalGroup(row) ?? '')
                const category = change?.category ?? (row.state === 'ready' ? row.transaction.category : '')
                return (
                  <article
                    key={row.rowId}
                    className={css.importRow}
                    data-bill-row={row.rowId}
                    data-active={row.rowId === active}
                  >
                    <Checkbox
                      className={css.rowSelection}
                      label={t('selectRecord', { name: row.transaction.description })}
                      checked={checked}
                      disabled={disabled}
                      onChange={(v) =>{  toggle(row, v) }}
                    />
                    <button
                      type="button"
                      className={css.billLine}
                      aria-expanded={row.rowId === active}
                      onClick={() =>{  focusRow(row.rowId === active ? undefined : row.rowId) }}
                      onKeyDown={(e) => {
                        if (e.key === ' ') {
                          e.preventDefault()
                          if (!disabled && !e.repeat) toggle(row, !checked)
                        }
                        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                          e.preventDefault()
                          const i = index + (e.key === 'ArrowDown' ? 1 : -1)
                          const next = shown[i]
                          if (next) {
                            focusRow(next.rowId)
                            list.current
                              ?.querySelectorAll<HTMLButtonElement>('[data-bill-row] button[aria-expanded]')
                              [i]?.focus()
                          }
                        }
                      }}
                    >
                      <span>
                        {row.transaction.transactionDateTime &&
                          new Date(row.transaction.transactionDateTime).toLocaleDateString(locale)}
                      </span>
                      <strong title={name}>
                        {groupedView && group && group.length > 1 ? '×' + String(group.length) + ' · ' : ''}
                        {name}
                      </strong>
                      <span>{from ? from.name : row.method || t('unassigned')}</span>
                      <span>
                        {to
                          ? t(to.kind === 'credit' ? 'repay' : 'transfer')
                          : row.refundOf
                            ? t('refund')
                            : category
                              ? categoryLabel(category, t)
                              : row.direction}
                      </span>
                      <b>{money(row.transaction.amount, row.transaction.currency ?? null, locale)}</b>
                      <span title={issue ? t(issue) : row.reason ? t(row.reason) : t(state)}>
                        <Tag tone={state === 'ready' ? 'quiet' : state === 'review' ? 'warning' : 'neutral'}>
                          {t(state)}
                        </Tag>
                      </span>
                    </button>
                    {issue && <span className={css.billIssue}>{t(issue)}</span>}
                  </article>
                )
              })}
            </div>
            {detail
              ? renderDetail(detail)
              : editing &&
                panel && (
                <aside className={css.billAside}>
                  <div className={css.billHeading}>
                    <strong>{t('editCount', { count: editRows.length })}</strong>
                    <Button variant="outline" size="sm" onClick={() =>{  showPanel(false) }}>
                      {t('close')}
                    </Button>
                  </div>
                  <span className={css.help}>{t('billScope')}</span>
                  <div className={css.actions}>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() =>{  mark(visible.filter(editable).map(r => r.rowId)) }}
                    >
                      {t('matchingRows')}
                    </Button>
                    <Button size="sm" variant="outline" disabled={locked} onClick={() =>{  mark([]) }}>
                      {t('clearEdit')}
                    </Button>
                  </div>
                  {available.length > 0 && (
                    <div className={css.actions}>
                      <DesignSelect
                        aria-label={t('fund')}
                        disabled={locked}
                        value={batchFund}
                        options={fundOptions.filter(
                          o =>
                            !o.value || available.some(f => f.id === o.value && selectedCurrencies.has(f.currency)),
                        )}
                        onChange={setBatchFund}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          locked ||
                            !editRows.length ||
                            selectedCurrencies.size !== 1 ||
                            (!!batchFund &&
                              !available.some(f => f.id === batchFund && selectedCurrencies.has(f.currency)))
                        }
                        onClick={() => {
                          const next = { ...overrides }
                          for (const row of editRows) {
                            if (row.refundOf) continue
                            const old = next[row.rowId]
                            next[row.rowId] = {
                              ...old,
                              accountId: available.find(f => f.id === batchFund)?.id ?? null,
                            }
                            delete next[row.rowId]?.link
                          }
                          setOverrides(next)
                        }}
                      >
                        {t('applyFunds')}
                      </Button>
                    </div>
                  )}
                  {editRows.some(
                    r =>
                      !overrides[r.rowId]?.destination &&
                        !r.refundOf &&
                        r.state !== 'duplicate' &&
                        r.state !== 'invalid',
                  ) && (
                    <fieldset disabled={locked} aria-label={t('batchClassification')}>
                      <legend>{t('batchClassification')}</legend>
                      <div className={css.pair}>
                        <label>
                          {t('type')}
                          <DesignSelect
                            aria-label={t('type')}
                            disabled={locked}
                            value={batchType}
                            options={[
                              { value: 'expense', label: t('expense') },
                              { value: 'income', label: t('income') },
                            ]}
                            onChange={(next) => {
                              setBatchType(next === 'income' ? 'income' : 'expense')
                              setBatchCategory('')
                            }}
                          />
                        </label>
                        <CategoryField
                          value={batchCategory}
                          options={options.filter(option => option.type === batchType)}
                          disabled={locked}
                          onChange={setBatchCategory}
                          t={t}
                        />
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked || !editRows.length || !batchCategoryAvailable}
                        onClick={() => {
                          if (locked || !batchCategoryAvailable) return
                          const next = { ...overrides }
                          for (const row of editRows)
                            if (!next[row.rowId]?.destination && !row.refundOf && !row.internal)
                              next[row.rowId] = { ...next[row.rowId], type: batchType, category: batchCategory }
                          setOverrides(next)
                        }}
                      >
                        {t('applyClassification')}
                      </Button>
                    </fieldset>
                  )}

                  {selectedCurrencies.size > 1 && <p className={css.help}>{t('splitCurrencies')}</p>}
                </aside>
              )}
          </div>
          <div className={css.billBottom}>
            {pages > 1 && (
              <div className={css.actions}>
                <span>{t('pageInfo', { page: current, pages, count: visible.length })}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current <= 1}
                  onClick={() => {
                    focusRow(undefined)
                    setPage(current - 1)
                  }}
                >
                  {t('previous')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current >= pages}
                  onClick={() => {
                    focusRow(undefined)
                    setPage(current + 1)
                  }}
                >
                  {t('next')}
                </Button>
              </div>
            )}

            <details className={css.billSummary}>
              <summary>
                {t('billSummary')}
                {missing.length > 0 && ' · ' + t('accountCount', { count: missing.length })}
              </summary>
              <div className={css.billReport}>
                <p>{t('expires', { time: new Date(bundle.value.expiresAt).toLocaleString(locale) })}</p>
                <p>{t(history ? 'historyHelp' : 'specialHelp')}</p>
                {missing.length > 0 && <p>{t('newAccounts')}</p>}
                {missing.map(f => (
                  <div key={f.id}>{label(f)}</div>
                ))}
                {!!groups.length && (
                  <details>
                    <summary>{t('sameMethod')}</summary>
                    {groups.map(([key, { name, currency, items }]) => {
                      const ids = new Set(items.map(({ row, field }) => overrides[row.rowId]?.[field]))
                      return (
                        <label key={key}>
                          {name} · {currency} · {items.length}
                          <DesignSelect
                            disabled={locked}
                            value={ids.size === 1 ? ([...ids][0] ?? '') : ''}
                            options={available
                              .filter(f => f.currency === currency)
                              .map(f => ({ value: f.id, label: label(f) }))}
                            onChange={(id) => {
                              const chosen = available.find(f => f.id === id)
                              if (!chosen) return
                              const next = { ...overrides }
                              for (const { row, field } of items) {
                                const value = { ...next[row.rowId], [field]: chosen.id }
                                if (field === 'destination') delete value.regular
                                delete value.link
                                next[row.rowId] = value
                              }
                              setOverrides(next)
                            }}
                          />
                        </label>
                      )
                    })}
                  </details>
                )}
                {available.length > 0 && (
                  <p>
                    {t('impact')} ·{' '}
                    {[...impact]
                      .map(
                        ([fund, cents]) =>
                          fund.name + ' ' + money(Number(cents) / scale(fund), fund.currency, locale),
                      )
                      .join(' · ') || t('noImpact')}
                  </p>
                )}
                {history && [...changes].some(([, v]) => v.minor !== 0n) && (
                  <div>
                    <strong>{t('budgetImpact')}</strong>
                    {[...changes].map(
                      ([key, c]) =>
                        c.minor !== 0n && (
                          <p key={key}>
                            {t(c.type)} · {categoryLabel(c.category, t)} ·{' '}
                            {money(Number(c.minor) / c.factor, c.currency, locale)}
                          </p>
                        ),
                    )}
                  </div>
                )}
                {!!covered.size && (
                  <p className={css.help}>
                    {t('covered')} · {[...covered].map(f => f.name).join(' / ')}
                  </p>
                )}
              </div>
            </details>
          </div>
          {(deficit || unresolved) && (
            <InlineNotice tone="warning">
              {t(deficit ? 'insufficientFunds' : (unresolved && originalIssue(unresolved)) || 'reviewFunds')}
            </InlineNotice>
          )}
        </>
      )}
      {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
      {updated && !error && <span className={css.help}>{t('previewUpdated')}</span>}
      {bundle && !replacing && (
        <footer className={css.billHeading}>
          <strong>{t('selectedRows', { count: selected.length })}</strong>
          {!editing && (
            <Button
              variant="outline"
              size="sm"
              disabled={locked}
              onClick={() =>{
                setSelected([
                  ...new Set([
                    ...selected,
                    ...visible.filter(row => status(row) === 'ready' && !row.similar).map(r => r.rowId),
                  ]),
                ]) }
              }
            >
              {t('selectReady')}
            </Button>
          )}
          <span className={css.billFile} />
          {bundle.input && (
            <Button variant="outline" size="sm" disabled={locked} onClick={() => void parse(modeUsed, temporary, true)}>
              {t('reviewAgain')}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || !selected.length || (!pending && (deficit || !!unresolved))}
            onClick={() => {
              void submit()
            }}
          >
            {t(
              pending
                ? 'retry'
                : history
                  ? missing.length
                    ? 'historyCreate'
                    : 'historyApply'
                  : missing.length
                    ? 'createAndImport'
                    : 'importSelected',
            )}
          </Button>
        </footer>
      )}
      {dialog && (
        <Modal open title={t(dialog.titleKey)} closeLabel={t('close')} onClose={() =>{  ask(undefined) }}>
          <p>{t(dialog.body)}</p>
          <div className={css.formActions}>
            <Button variant="outline" onClick={() =>{  ask(undefined) }}>
              {t('keepReview')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                ask(undefined)
                dialog.action()
              }}
            >
              {t(dialog.titleKey === 'leaveImport' ? 'discardImport' : dialog.titleKey)}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  )
}
