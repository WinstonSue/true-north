/** Account balances, journal and reviewed money movements. */
import { CurrencyField } from './Fields.tsx'
import { useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Button, Input, Modal, InlineNotice, DesignSelect } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  AssetBook,
  AssetCommand,
  ExpenseCommandId,
  Fund,
  FundDetails,
  FundMove,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type { LedgerEditorProps } from './ExpenseEditorDialog.tsx'
import type { ExpenseActions } from './types.ts'
import type { ExpenseLocaleKey } from './locales.ts'
import { localDateTime, money } from './format.ts'
import css from './ExpensePage.module.css'

type Props = Pick<PropsLocale<'trueNorthExpense'>, 't'> &
  Pick<ExpenseActions, 'execute'> & {
    actions: LedgerEditorProps['actions']
    common?: string[] | undefined
    defaultCode?: string | undefined
    currencies: (string | null)[]
    book: AssetBook
    locale: string
    accounts: boolean
  }
type Draft =
  | { kind: 'openFund' }
  | { kind: 'transfer'; repay?: Fund }
  | { kind: 'editFund' | 'reconcile'; fund: Fund }
  | { kind: 'undoMove'; move: FundMove }
  | { kind: 'undoCorrections'; batch: NonNullable<AssetBook['corrections']>[number] }
const kinds = ['bank', 'credit', 'wallet', 'cash', 'deposit', 'fundAccount', 'custom'] as const

/** Render balances without applying the transaction list filters.
 * @param props - Current account book and command executor.
 * @returns Account overview, history and action dialog.
 */
export function Assets({
  book,
  locale,
  t,
  execute,
  accounts,
  actions,
  common,
  defaultCode,
  currencies,
  pageSize,
}: Props & { pageSize: number }) {
  const [draft, edit] = useState<Draft>()
  const [hidden, hide] = useState(false)
  const groups = Array.from(
    new Set(book.funds.filter(f => accounts || !f.archived).map(f => f.currency)),
    currency => ({ currency, ...book.totals.find(t => t.currency === currency) }),
  )
  const [focus, filter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const entries = [
    ...book.moves.map(move => ({ at: move.at, id: move.id, move, tx: undefined })),
    ...(book.journal ?? []).map(tx => ({ at: tx.transactionDateTime, id: tx.id, tx, move: undefined })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const [requestedPage, setPage] = useState(1)
  const matches = entries.filter(({ at, tx, move }) => {
    const date = new Date(Date.parse(at) + 28800000).toISOString().slice(0, 10)
    return (
      (!from || date >= from) &&
      (!to || date <= to) &&
      (!focus || tx?.accountId === focus || move?.origin === focus || move?.destination === focus)
    )
  })
  const pages = Math.max(1, Math.ceil(matches.length / pageSize))
  const page = Math.min(requestedPage, pages)
  const show = (amount: number, currency: string) => (hidden ? '••••' : money(amount, currency, locale))
  const active = book.funds.filter(f => !f.archived)
  const find = (id: string) => book.funds.find(f => f.id === id)
  const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10)
  return (
    <div className={css.assets}>
      <div className={css.actions}>
        <Button
          variant="soft"
          onClick={() =>{  edit({ kind: 'openFund' }) }}
        >
          {t('openFund')}
        </Button>
        <Button
          variant="outline" className={css.neutralAction}
          disabled={!active.some((f, i) => active.some((other, j) => i !== j && f.currency === other.currency))}
          onClick={() =>{  edit({ kind: 'transfer' }) }}
        >
          {t('transfer')}
        </Button>
        <Button variant="outline" className={css.neutralAction} onClick={() =>{  hide(!hidden) }}>
          {t(hidden ? 'reveal' : 'conceal')}
        </Button>
      </div>
      {!book.funds.length && <p className={css.help}>{t('fundHelp')}</p>}
      <div className={css.summaryGrid}>
        {groups.map(group => (
          <section key={group.currency} className={css.assetGroup}>
            <div className={css.assetLine}>
              <strong>
                {group.currency} · {t(group.debt === undefined ? 'balance' : 'netAssets')}
              </strong>
              <strong className={group.balance === undefined || hidden ? undefined : css.netValue}>{group.balance === undefined ? t('pendingBalance') : show(group.balance, group.currency)}</strong>
            </div>
            {group.assets !== undefined && group.debt !== undefined && (
              <div className={css.assetLine}>
                <span>
                  {t('balance')} · {show(group.assets, group.currency)}
                </span>
                <span>
                  {t('outstanding')} · {show(group.debt, group.currency)}
                </span>
              </div>
            )}
          </section>
        ))}
        {!accounts &&
          !hidden &&
          book.currentMonth?.map(group => (
            <div key={group.currency} className={css.assetLine}>
              <strong>
                {t('thisMonth')} · {group.currency ?? t('currencyUnknown')}
              </strong>
              <span className={css.incomeValue}>
                {t('income')} {money(group.income, group.currency, locale)}
              </span>
              <span className={css.expenseValue}>
                {t('expense')} {money(group.expense, group.currency, locale)}
              </span>
            </div>
          ))}
      </div>
      <div className={css.balanceLayout}>
        <div className={css.accountList}>
          {groups.map(group => (
            <section key={group.currency} className={css.assetGroup}>
              <strong className={css.currency}>{group.currency}</strong>
              {book.funds
                .filter(f => f.currency === group.currency && (accounts || !f.archived || f.balance !== 0))
                .map(f => (
                  <div className={css.assetLine} key={f.id}>
                    <div>
                      <strong>{f.name}</strong>
                      <div className={css.help}>
                        {[t(f.kind), f.institution, f.archived ? t('archived') : '', accounts ? f.note : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {f.maturity && !f.archived && (
                        <div>
                          {t(f.maturity <= today ? 'matured' : 'maturity')} · {f.maturity}
                        </div>
                      )}
                      {accounts && (
                        <div className={css.help}>
                          {t(f.kind === 'credit' ? 'openingDebt' : 'opening')} ·{' '}
                          {f.pending
                            ? t('pendingBalance')
                            : show(f.kind === 'credit' ? -f.opening : f.opening, f.currency) +
                              ' · ' +
                              new Date(f.since).toLocaleString(locale)}
                        </div>
                      )}
                    </div>
                    <span>
                      {f.pending
                        ? t('pendingBalance')
                        : f.kind === 'credit'
                          ? t(f.balance > 0 ? 'overpaid' : 'outstanding') + ' · ' + show(Math.abs(f.balance), f.currency)
                          : show(f.balance, f.currency)}
                    </span>
                    <div className={css.actions}>
                      {!f.archived && f.kind === 'credit' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!active.some(o => o.kind !== 'credit' && o.currency === f.currency)}
                          onClick={() =>{  edit({ kind: 'transfer', repay: f }) }}
                        >
                          {t('repay')}
                        </Button>
                      )}
                      {!f.archived && (
                        <Button size="sm" variant="outline" onClick={() =>{  edit({ kind: 'reconcile', fund: f }) }}>
                          {t(f.pending ? (f.kind === 'credit' ? 'outstanding' : 'actual') : 'reconcile')}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() =>{  edit({ kind: 'editFund', fund: f }) }}>
                        {t('editFund')}
                      </Button>
                    </div>
                  </div>
                ))}
              {!accounts && !hidden && group.balance !== undefined && (
                <details>
                  <summary>{t('history')}</summary>
                  {book.history
                    .filter(h => h.currency === group.currency)
                    .map(h => (
                      <div className={css.assetLine} key={h.month}>
                        {h.month}
                        <span>{show(h.balance, h.currency)}</span>
                      </div>
                    ))}
                </details>
              )}
            </section>
          ))}
          {book.corrections?.map(batch => (
            <div className={css.assetLine} key={batch.id}>
              <span>
                {new Date(batch.at).toLocaleString(locale)} · {t('selectedCount', { count: batch.count })}
              </span>
              <Button size="sm" variant="outline" onClick={() =>{  edit({ kind: 'undoCorrections', batch }) }}>
                {t('undoCorrections')}
              </Button>
            </div>
          ))}
        </div>
        {entries.length > 0 && (
          <section>
            <div className={css.actions}>
              <strong>{t('accountJournal')}</strong>
              <DesignSelect
                aria-label={t('fund')}
                value={focus}
                options={[
                  { value: '', label: t('allFunds') },
                  ...book.funds.map(f => ({
                    value: f.id,
                    label: [f.name, f.institution, f.currency].filter(Boolean).join(' · '),
                  })),
                ]}
                onChange={(value) => {
                  filter(value)
                  setPage(1)
                }}
              />
              <label>
                {t('from')}
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value)
                    setPage(1)
                  }}
                />
              </label>
              <label>
                {t('to')}
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value)
                    setPage(1)
                  }}
                />
              </label>
            </div>
            {matches.slice((page - 1) * pageSize, page * pageSize).map(({ id, at, tx, move }) => (
              <div key={id} className={css.assetLine}>
                <div>
                  {tx
                    ? [find(tx.accountId ?? '')?.name, t(tx.refundOf ? 'refund' : tx.type), tx.description]
                      .filter(Boolean)
                      .join(' · ')
                    : (find(move.origin)?.name ?? '') +
                      (move.destination
                        ? ' → ' +
                          (find(move.destination)?.name ?? '') +
                          (find(move.destination)?.kind === 'credit' ? ' · ' + t('repay') : '')
                        : ' · ' + t('reconcile'))}
                  <div className={css.help}>
                    {new Date(at).toLocaleString(locale)}
                    {move?.note && ' · ' + move.note}
                  </div>
                </div>
                <span data-type={!hidden && tx ? (tx.refundOf ? 'refund' : tx.type) : undefined}>
                  {tx
                    ? show(tx.type === 'expense' && !tx.refundOf ? -tx.amount : tx.amount, tx.currency ?? '')
                    : show(
                      move.destination && move.origin === focus ? -move.amount : move.amount,
                      find(move.origin)?.currency ?? '',
                    )}
                </span>
                {move && !move.correction && (
                  <Button size="sm" variant="outline" onClick={() =>{  edit({ kind: 'undoMove', move }) }}>
                    {t('undoMove')}
                  </Button>
                )}
              </div>
            ))}
            {pages > 1 && (
              <footer className={css.footer}>
                <span className={css.pageSummary}>{t('pageInfo', { page, pages, count: matches.length })}</span>
                <Button variant="outline" size="sm" disabled={page === 1} onClick={() =>{  setPage(page - 1) }}>
                  {t('previous')}
                </Button>
                <Button variant="outline" size="sm" disabled={page === pages} onClick={() =>{  setPage(page + 1) }}>
                  {t('next')}
                </Button>
              </footer>
            )}
          </section>
        )}
      </div>
      {draft && (
        <AssetDialog
          {...{ draft, book, locale, t, execute, accounts, actions, common, defaultCode, currencies }}
          close={() =>{  edit(undefined) }}
        />
      )}
    </div>
  )
}

function AssetDialog({
  draft,
  book,
  locale,
  t,
  execute,
  actions,
  common,
  defaultCode,
  currencies,
  close,
}: Props & { draft: Draft; close: () => void }) {
  const fund = 'fund' in draft ? draft.fund : undefined
  const [details, change] = useState<FundDetails>(() => ({
    name: fund?.name ?? '',
    kind: fund?.kind ?? 'bank',
    institution: fund?.institution ?? '',
    note: fund?.note ?? '',
    method: fund?.method ?? '',
    position: fund?.position ?? book.funds.length,
    maturity: fund?.maturity ?? '',
  }))
  const [currency, setCurrency] = useState(defaultCode ?? 'CNY')
  const repay = draft.kind === 'transfer' ? draft.repay : undefined
  const credit = (draft.kind === 'openFund' || draft.kind === 'reconcile') && details.kind === 'credit'
  const [value, setValue] = useState(repay && repay.balance < 0 ? String(-repay.balance) : '')
  const balance = credit ? -Number(value) : Number(value)
  const [at, setAt] = useState(() => localDateTime())
  const [defaultTime] = useState(at)
  const [archived, archive] = useState(fund?.archived ?? false)
  const [note, setNote] = useState('')
  const active = book.funds.filter(f => !f.archived)
  const sources = repay ? active.filter(f => f.kind !== 'credit' && f.currency === repay.currency) : active
  const [source, setSource] = useState<string>(repay && sources.length === 1 ? sources[0]?.id ?? '' : '')
  const [target, setTarget] = useState<string>(repay?.id ?? '')
  const [error, fail] = useState<ExpenseLocaleKey>()
  const [locked, wait] = useState(false)
  const origin = active.find(f => f.id === source)
  const targets = repay ? [repay] : active.filter(f => f.currency === origin?.currency && f.id !== source)
  function command(): AssetCommand | undefined {
    switch (draft.kind) {
      case 'openFund':
        return { kind: draft.kind, details, currency, opening: balance, since: new Date(at).toISOString() }
      case 'editFund':
        return { kind: draft.kind, details, id: draft.fund.id, revision: draft.fund.revision, archived }
      case 'reconcile':
        return { kind: draft.kind, id: draft.fund.id, expectedBalance: draft.fund.balance, actual: balance, note }
      case 'undoCorrections':
        return { kind: draft.kind, id: draft.batch.id }
      case 'undoMove':
        return { kind: draft.kind, id: draft.move.id }
      case 'transfer': {
        const destination = targets.find(f => f.id === target)
        if (origin && destination)
          return {
            kind: draft.kind,
            origin: origin.id,
            destination: destination.id,
            amount: Number(value),
            at: at === defaultTime ? new Date().toISOString() : new Date(at).toISOString(),
            note,
          }
      }
    }
    return undefined
  }
  async function save() {
    if (locked) return
    const input = command()
    if (!input) {
      fail('invalidSelection')
      return
    }
    const request = { command: input, id: brandString<ExpenseCommandId>(randomUUID()) }
    wait(true)
    actions.begin(request)
    try {
      const response = await execute(request.command, request.id)
      if (!response.ok) {
        actions.uncertain(request.id)
        close()
        return
      }
      actions.settled(request.id, response.value)
      const result = response.value
      if (result.status === 'applied' || result.status === 'noop') close()
      else fail(result.status === 'rejected' ? result.code : 'conflict')
    } catch (_error) {
      actions.uncertain(request.id)
      close()
    } finally {
      wait(false)
    }
  }
  const option = (f: Fund) => ({
    value: f.id,
    label: [
      f.name,
      f.institution,
      f.pending
        ? f.currency + ' · ' + t('pendingBalance')
        : f.kind === 'credit'
          ? t(f.balance > 0 ? 'overpaid' : 'outstanding') + ' · ' + money(Math.abs(f.balance), f.currency, locale)
          : money(f.balance, f.currency, locale),
    ]
      .filter(Boolean)
      .join(' · '),
  })
  return (
    <Modal
      open
      className={css.dialog ?? ''}
      contentClassName={css.dialogContent ?? ''}
      title={t(repay ? 'repay' : draft.kind)}
      closeLabel={t('close')}
      onClose={() => {
        if (!locked) close()
      }}
    >
      <form
        className={css.form}
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <fieldset disabled={locked}>
          {(draft.kind === 'openFund' || draft.kind === 'editFund') && (
            <>
              <label>
                {t('fundType')}
                <DesignSelect
                  aria-label={t('fundType')}
                  disabled={locked || fund?.kind === 'credit'}
                  value={details.kind}
                  options={kinds
                    .filter(k => !fund || (k === 'credit') === (fund.kind === 'credit'))
                    .map(k => ({ value: k, label: t(k) }))}
                  onChange={(v) =>{  change({ ...details, kind: kinds.find(k => k === v) ?? 'custom' }) }}
                />
              </label>
              <div className={css.pair}>
                {(['name', 'institution', 'method', 'note'] as const).map(k => (
                  <label key={k}>
                    {t(k)}
                    <Input
                      required={k === 'name'}
                      value={details[k]}
                      onChange={(e) =>{  change({ ...details, [k]: e.target.value }) }}
                    />
                  </label>
                ))}
              </div>
              <label>
                {t('position')}
                <Input
                  type="number"
                  value={String(details.position)}
                  onChange={(e) =>{  change({ ...details, position: Number(e.target.value) }) }}
                />
              </label>
              {details.kind === 'deposit' && (
                <label>
                  {t('maturity')}
                  <Input
                    type="date"
                    value={details.maturity}
                    onChange={(e) =>{  change({ ...details, maturity: e.target.value }) }}
                  />
                </label>
              )}
              {draft.kind === 'openFund' ? (
                <CurrencyField
                  common={common}
                  t={t}
                  value={currency}
                  disabled={locked}
                  known={currencies}
                  onChange={setCurrency}
                />
              ) : (
                <label>
                  <input
                    type="checkbox"
                    checked={archived}
                    disabled={(fund?.balance !== 0 || fund.pending) && !archived}
                    onChange={(e) =>{  archive(e.target.checked) }}
                  />
                  {t('archive')}
                </label>
              )}
            </>
          )}
          {draft.kind === 'transfer' && (
            <>
              <label>
                {t('origin')}
                <DesignSelect
                  disabled={locked}
                  value={source}
                  options={sources.map(option)}
                  onChange={(v) => {
                    setSource(v)
                    if (!repay) setTarget('')
                  }}
                />
              </label>
              <label>
                {t('destination')}
                <DesignSelect
                  disabled={locked || !!repay}
                  value={target}
                  options={targets.map(option)}
                  onChange={setTarget}
                />
              </label>
            </>
          )}
          {draft.kind === 'reconcile' && <p>{option(draft.fund).label}</p>}
          {draft.kind === 'undoMove' && (
            <p>
              {t('undoHelp')} · {book.funds.find(f => f.id === draft.move.origin)?.name}{' '}
              {draft.move.destination && ' → ' + (book.funds.find(f => f.id === draft.move.destination)?.name ?? '')} ·{' '}
              {money(draft.move.amount, book.funds.find(f => f.id === draft.move.origin)?.currency ?? null, locale)} ·{' '}
              {draft.move.note}
            </p>
          )}
          {draft.kind === 'undoCorrections' && (
            <p>
              {t('undoHelp')} · {new Date(draft.batch.at).toLocaleString(locale)} · {draft.batch.count}
            </p>
          )}
          {draft.kind !== 'editFund' && draft.kind !== 'undoMove' && draft.kind !== 'undoCorrections' && (
            <label>
              {t(
                credit
                  ? 'outstanding'
                  : draft.kind === 'openFund'
                    ? 'opening'
                    : draft.kind === 'reconcile'
                      ? 'actual'
                      : 'amount',
              )}
              <Input
                required
                type="number"
                min={credit ? undefined : '0'}
                step="any"
                value={value}
                onChange={(e) =>{  setValue(e.target.value) }}
              />
            </label>
          )}
          {(draft.kind === 'openFund' || draft.kind === 'transfer') && (
            <label>
              {t('date')}
              <Input required type="datetime-local" value={at} onChange={(e) =>{  setAt(e.target.value) }} />
            </label>
          )}
          {(draft.kind === 'transfer' || draft.kind === 'reconcile') && (
            <label>
              {t('note')}
              <Input value={note} onChange={(e) =>{  setNote(e.target.value) }} />
            </label>
          )}
          {credit ? (
            <p className={css.help}>{t('debtHelp')}</p>
          ) : (
            draft.kind === 'openFund' && <p className={css.help}>{t('fundHelp')}</p>
          )}
        </fieldset>
        {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
        <div className={css.formActions}>
          <Button type="button" disabled={locked} variant="outline" onClick={close}>
            {t('cancel')}
          </Button>
          <Button type="submit" disabled={locked} variant="primary">
            {t('save')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
