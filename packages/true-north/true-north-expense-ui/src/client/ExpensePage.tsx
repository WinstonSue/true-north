/** Native personal-ledger views and explicit user command forms. */
import { useEffect, useRef } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  Button,
  Checkbox,
  DesignDatePicker,
  DesignDateTimePicker,
  DesignSelect,
  EmptyState,
  IconFlatListOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  PanelHeader,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  CurrencyAssignment,
  ExpenseBudget,
  ExpenseCommand,
  ExpenseCommandId,
  ExpenseSnapshot,
  ExpenseTransaction,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type { ExpenseActions } from './types.ts'
import { CategoryField, CurrencyField } from './Fields.tsx'
import { categoryLabel, localDateTime, money } from './format.ts'
import { ImportBills } from './ImportBills.tsx'
import type { ExpenseEditor as Editor } from './model.ts'
import { expenseLocation, type createExpenseStore, type ExpenseEditorState } from './store.ts'
import type { ExpenseLocaleKey } from './locales.ts'
import css from './ExpensePage.module.css'

type Props = PropsRuntime<'main'> & PropsRenderFactories &
  PropsLocale<'trueNorthExpense'> &
  InjectFace<ExpenseActions> &
  PropsStore<ReturnType<typeof createExpenseStore>>

function transactionEditor(entry?: ExpenseTransaction): Editor {
  return {
    kind: 'transaction',
    commandId: randomUUID() as ExpenseCommandId,
    ...(entry ? { entry } : {}),
    type: entry?.type ?? 'expense',
    amount: entry ? String(entry.amount) : '',
    currency: entry?.currency ?? (entry ? '' : 'CNY'),
    category: entry?.category ?? 'other_expense',
    description: entry?.description ?? '',
    tags: entry?.tags.join(', ') ?? '',
    date: localDateTime(entry?.transactionDateTime),
  }
}
function budgetEditor(entry?: ExpenseBudget): Editor {
  return {
    kind: 'budget',
    commandId: randomUUID() as ExpenseCommandId,
    ...(entry ? { entry } : {}),
    amount: entry ? String(entry.amount) : '',
    currency: entry?.currency ?? (entry ? '' : 'CNY'),
    category: entry?.category ?? 'other_expense',
    period: entry?.period ?? 'monthly',
    startDate: entry?.startDate ?? localDateTime().slice(0, 10),
    endDate: entry?.endDate ?? '',
  }
}
function commandFor(editor: Editor): ExpenseCommand | ExpenseLocaleKey {
  switch (editor.kind) {
    case 'transaction': {
      if (!editor.currency.trim()) return 'chooseCurrency'
      const date = new Date(editor.date)
      if (!Number.isFinite(date.getTime())) return 'invalidDate'
      const input = {
        type: editor.type,
        amount: Number(editor.amount),
        currency: editor.currency,
        category: editor.category,
        description: editor.description,
        tags: editor.tags
          .split(/[,，]/u)
          .map(tag => tag.trim())
          .filter(Boolean),
        transactionDateTime: date.toISOString(),
      }
      return editor.entry
        ? { kind: 'updateTransaction', id: editor.entry.id, expectedRevision: editor.entry.revision, input }
        : { kind: 'createTransaction', input }
    }
    case 'budget': {
      if (!editor.currency.trim()) return 'chooseCurrency'
      const input = {
        amount: Number(editor.amount),
        currency: editor.currency,
        category: editor.category,
        period: editor.period,
        startDate: editor.startDate,
        endDate: editor.endDate || null,
      }
      return editor.entry
        ? { kind: 'updateBudget', id: editor.entry.id, expectedRevision: editor.entry.revision, input }
        : { kind: 'createBudget', input }
    }
    case 'deleteTransaction':
      return { kind: 'deleteTransaction', id: editor.entry.id, expectedRevision: editor.entry.revision }
    case 'deleteBudget':
      return { kind: 'deleteBudget', id: editor.entry.id, expectedRevision: editor.entry.revision }
    case 'currency':
      return { kind: 'assignCurrency', input: editor.input }
    default:
      return assertNever(editor)
  }
}

type LedgerEditorProps = ExpenseEditorState & PropsLocale<'trueNorthExpense'> & {
  actions: Pick<Props['actions'], 'begin' | 'close' | 'edit' | 'invalid' | 'settled' | 'uncertain'>
  execute: ExpenseActions['execute']
  options: ExpenseSnapshot['options']['categories']
  locale: string
  onSaved?: () => void
}

function ExpenseEditorDialog({ actions, editor, busy, pending, error, execute, options, locale, onSaved, t }: LedgerEditorProps) {
  const close = actions.close
  const setEditor = actions.edit
  const amount = (value: number, currency: string | null): string => money(value, currency, locale)
  const isDelete = editor?.kind === 'deleteTransaction' || editor?.kind === 'deleteBudget'
  const title =
    editor?.kind === 'transaction'
      ? t(editor.entry ? 'editTransaction' : 'addTransaction')
      : editor?.kind === 'budget'
        ? t(editor.entry ? 'editBudget' : 'addBudget')
        : editor?.kind === 'currency'
          ? t('assignCurrency')
          : t('deleteTitle')
  const save = async (): Promise<void> => {
    if (!editor || busy) return
    const prepared = pending?.command ?? commandFor(editor)
    if (typeof prepared === 'string') {
      actions.invalid(prepared)
      return
    }
    const submission = pending ?? { command: prepared, id: editor.commandId }
    actions.begin(submission)
    let response
    try {
      response = await execute(submission.command, submission.id)
    } catch (_error) {
      actions.uncertain(submission.id)
      return
    }
    if (!response.ok) {
      actions.uncertain(submission.id)
      return
    }
    actions.settled(submission.id, response.value)
    if (response.value.status === 'applied' || response.value.status === 'noop') onSaved?.()
  }
  return (
    <Modal
      open={editor !== undefined}
      {...(isDelete ? { tone: 'warning' as const } : {})}
      title={title}
      closeLabel={t('close')}
      onClose={close}
      className={css.dialog ?? ''}
      contentClassName={css.dialogContent ?? ''}
    >
      {editor && (
        <form
          className={css.form}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <fieldset disabled={busy || pending !== undefined}>
            {editor.kind === 'transaction' && (
              <>
                <div className={css.pair}>
                  <label>
                    {t('type')}
                    <DesignSelect
                      aria-label={t('type')}
                      disabled={busy || pending !== undefined}
                      value={editor.type}
                      options={[
                        { value: 'expense', label: t('expense') },
                        { value: 'income', label: t('income') },
                      ]}
                      onChange={(next) => {
                        const type = next === 'income' ? 'income' : 'expense'
                        setEditor({ ...editor, type, category: type === 'income' ? 'other_income' : 'other_expense' })
                      }}
                    />
                  </label>
                  <label>
                    {t('amount')}
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={editor.amount}
                      onChange={(event) => {
                        setEditor({ ...editor, amount: event.target.value })
                      }}
                      data-modal-autofocus
                    />
                  </label>
                </div>
                <CurrencyField
                  value={editor.currency}
                  onChange={(currency) => {
                    setEditor({ ...editor, currency })
                  }}
                  t={t}
                />
                <CategoryField
                  value={editor.category}
                  options={options.filter(value => value.type === editor.type)}
                  disabled={busy || pending !== undefined}
                  onChange={(category) => {
                    setEditor({ ...editor, category })
                  }}
                  t={t}
                />
                <label>
                  {t('date')}
                  <DesignDateTimePicker
                    aria-label={t('date')}
                    allowClear={false}
                    disabled={busy || pending !== undefined}
                    value={editor.date}
                    onChange={(date) => {
                      setEditor({ ...editor, date })
                    }}
                  />
                </label>
                <label>
                  {t('descriptionLabel')}
                  <Input
                    value={editor.description}
                    onChange={(event) => {
                      setEditor({ ...editor, description: event.target.value })
                    }}
                  />
                </label>
                <label>
                  {t('tags')}
                  <Input
                    value={editor.tags}
                    onChange={(event) => {
                      setEditor({ ...editor, tags: event.target.value })
                    }}
                  />
                  <span className={css.help}>{t('tagsHelp')}</span>
                </label>
              </>
            )}
            {editor.kind === 'budget' && (
              <>
                <CategoryField
                  value={editor.category}
                  options={options.filter(value => value.type === 'expense')}
                  disabled={busy || pending !== undefined}
                  onChange={(category) => {
                    setEditor({ ...editor, category })
                  }}
                  t={t}
                />
                <label>
                  {t('amount')}
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={editor.amount}
                    onChange={(event) => {
                      setEditor({ ...editor, amount: event.target.value })
                    }}
                    data-modal-autofocus
                  />
                </label>
                <CurrencyField
                  value={editor.currency}
                  onChange={(currency) => {
                    setEditor({ ...editor, currency })
                  }}
                  t={t}
                />
                <label>
                  {t('period')}
                  <DesignSelect
                    aria-label={t('period')}
                    disabled={busy || pending !== undefined}
                    value={editor.period}
                    options={[
                      { value: 'monthly', label: t('monthly') },
                      { value: 'yearly', label: t('yearly') },
                    ]}
                    onChange={(next) => {
                      setEditor({ ...editor, period: next === 'yearly' ? 'yearly' : 'monthly' })
                    }}
                  />
                </label>
                <div className={css.pair}>
                  <label>
                    {t('startDate')}
                    <DesignDatePicker
                      aria-label={t('startDate')}
                      allowClear={false}
                      disabled={busy || pending !== undefined}
                      value={editor.startDate}
                      onChange={(startDate) => {
                        setEditor({ ...editor, startDate })
                      }}
                    />
                  </label>
                  <label>
                    {t('endDate')}
                    <DesignDatePicker
                      aria-label={t('endDate')}
                      disabled={busy || pending !== undefined}
                      value={editor.endDate}
                      onChange={(endDate) => {
                        setEditor({ ...editor, endDate })
                      }}
                    />
                  </label>
                </div>
              </>
            )}
            {isDelete && (
              <>
                <p className={css.bodyText}>{t('deleteHelp')}</p>
                <p className={css.deleteSummary}>
                  {editor.kind === 'deleteTransaction'
                    ? editor.entry.description
                    : categoryLabel(editor.entry.category, t)}{' '}
                  · {amount(editor.entry.amount, editor.entry.currency)}
                </p>
              </>
            )}
            {editor.kind === 'currency' && (
              <>
                <p className={css.bodyText}>{t('currencyAssignmentHelp')}</p>
                <p className={css.help}>{t('selectedCount', { count: editor.input.records.length })}</p>
                <CurrencyField
                  value={editor.input.currency}
                  onChange={(currency) => {
                    setEditor({ ...editor, input: { ...editor.input, currency } })
                  }}
                  t={t}
                />
              </>
            )}
          </fieldset>
          {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
          <div className={css.formActions}>
            <Button variant="outline" disabled={busy || pending !== undefined} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              {...(isDelete ? { tone: 'danger' as const } : {})}
              disabled={busy}
            >
              {t(pending ? 'retry' : isDelete ? 'remove' : 'save')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}

type WorkbenchProps = PropsRuntime<'trueNorth.workbench.recordActions'> & PropsLocale<'trueNorthExpense'>
  & InjectFace<Pick<ExpenseActions, 'execute' | 'hooks'>> & PropsStore<ReturnType<typeof createExpenseStore>>

/**
 * Edit an exact ledger record from its own workbench draft.
 * @param props - Live target, ledger resource, localized editor and the workbench-owned store.
 * @returns the record's edit entry and the shared ledger form.
 */
export function ExpenseWorkbenchActions(props: WorkbenchProps) {
  const { actions, reload, signal, t, target, visible } = props
  const state = props.useStore(value => value)
  const locale = props.useActiveLanguage(value => value)
  const snapshot = props.useResource<'true-north-expense'>('dsh-resource://true-north-expense/snapshot').value
  const location = snapshot && expenseLocation(snapshot, target)
  const transaction = location?.collection === 'transactions' ? snapshot?.transactions[location.index] : undefined
  const budget = location?.collection === 'budgets' ? snapshot?.budgets[location.index] : undefined
  const { editor } = state
  const ownsEditor = (editor?.kind === 'transaction' || editor?.kind === 'budget') && editor.entry?.id === String(target.id)
  if (!transaction && !budget && !ownsEditor) return null
  return <>
    <Button size="sm" variant="outline" disabled={state.pending !== undefined || state.busy}
      onClick={() => {
        if (signal.aborted) return
        if (transaction) actions.open(transactionEditor(transaction))
        else if (budget) actions.open(budgetEditor(budget))
      }}
    >{t(target.collection === 'transactions' ? 'editTransaction' : 'editBudget')}</Button>
    <ExpenseEditorDialog {...state} editor={visible && ownsEditor ? editor : undefined} t={t} actions={actions}
      execute={props.execute} options={snapshot?.options.categories ?? []} locale={locale}
      onSaved={() => { if (!signal.aborted) void reload() }} />
  </>
}

/** @param props - Native sidebar icon size. @returns the existing list glyph used for the ledger. */
export function ExpenseIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconFlatListOutlineRegular size={size} />
}

/**
 * Render transaction, budget and overview data from one native resource.
 * @param props - Ledger resources, localized labels and explicit user actions.
 * @returns the ledger with versioned command forms and reviewed imports.
 */
export function ExpensePage(props: Props) {
  const { t, actions } = props
  const locale = props.useActiveLanguage(value => value)
  const {
    view,
    filter,
    page,
    pageSize,
    selected,
    editor,
    importer,
    importResult,
    busy,
    pending,
    error,
    retry,
    located,
  } = props.useStore(value => value)
  const container = useRef<HTMLElement>(null)
  const focused = useRef(0)
  const setPage = actions.page
  const setPageSize = actions.pageSize
  const query = new URLSearchParams({
    currency: filter.currency,
    type: filter.type,
    from: filter.from,
    to: filter.to,
    period: filter.period,
    q: filter.query,
    retry: String(retry),
  })
  if (filter.category) query.append('category', filter.category)
  for (const tag of filter.tags
    .split(/[,，]/u)
    .map(value => value.trim())
    .filter(Boolean))
    query.append('tag', tag)
  const resource = props.useResource<'true-north-expense'>(`dsh-resource://true-north-expense/snapshot?${query}`)
  const data = resource.value
  const rows = view === 'budgets' ? (data?.budgets ?? []) : (data?.transactions ?? [])
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const targetIndex = located ? rows.findIndex(row => row.id === located.id) : -1
  const currentPage = targetIndex < 0 ? Math.min(page, pages) : Math.floor(targetIndex / pageSize) + 1
  useEffect(() => {
    if (!located || editor || importer || focused.current === located.request) return
    const row = [...(container.current?.querySelectorAll<HTMLElement>('[data-entity-id]') ?? [])].find(
      element => element.dataset.entityId === located.id,
    )
    if (row) {
      row.scrollIntoView({ block: 'nearest' })
      row.focus({ preventScroll: true })
      focused.current = located.request
    }
  }, [data, editor, importer, located])
  const open = actions.open
  const choose = actions.select
  const assign = (): void => {
    if (!data) return
    const input: CurrencyAssignment =
      view === 'budgets'
        ? {
          kind: 'budget',
          records: data.budgets
            .filter(row => selected.includes(row.id))
            .map(row => ({ id: row.id, expectedRevision: row.revision })),
          currency: '',
        }
        : {
          kind: 'transaction',
          records: data.transactions
            .filter(row => selected.includes(row.id))
            .map(row => ({ id: row.id, expectedRevision: row.revision })),
          currency: '',
        }
    open({ kind: 'currency', commandId: randomUUID() as ExpenseCommandId, input })
  }
  const amount = (value: number, currency: string | null): string => money(value, currency, locale)
  const options = data?.options.categories ?? []
  const changeFilter = actions.filter
  return (
    <section ref={container} className={css.page} aria-label={t('title')}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={t('title')}
        actions={(
          <>
            {view === 'transactions' && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className={css.headerAction}
                  onClick={() => {
                    actions.openImport(brandString<ExpenseCommandId>(randomUUID()))
                  }}
                >
                  {t('importBills')}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  className={css.headerAction}
                  icon={<IconPlusOutlineRegular size={13} />}
                  onClick={() => {
                    open(transactionEditor())
                  }}
                >
                  {t('addTransaction')}
                </Button>
              </>
            )}
            {view === 'budgets' && (
              <Button
                size="sm"
                variant="primary"
                className={css.headerAction}
                icon={<IconPlusOutlineRegular size={13} />}
                onClick={() => {
                  open(budgetEditor())
                }}
              >
                {t('addBudget')}
              </Button>
            )}
          </>
        )}
        tabs={(
          <nav className={css.viewTabs} aria-label={t('views')}>
            {(['transactions', 'budgets', 'overview'] as const).map(key => (
              <button
                key={key}
                type="button"
                className={css.viewTab}
                aria-pressed={view === key}
                onClick={() => {
                  actions.view(key)
                }}
              >
                {t(key)}
              </button>
            ))}
          </nav>
        )}
      />
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <div className={css.filters}>
            <div className={css.filterRow}>
              {view !== 'budgets' && (
                <div className={css.filterSearch}>
                  <Input
                    icon={<IconSearchOutlineRegular size={14} />}
                    aria-label={t('search')}
                    placeholder={t('search')}
                    value={filter.query}
                    onChange={(event) => {
                      changeFilter({ ...filter, query: event.target.value })
                    }}
                  />
                </div>
              )}
              {view !== 'budgets' && (
                <div className={css.filterSelect}>
                  <DesignSelect
                    aria-label={t('period')}
                    value={filter.period}
                    options={[
                      { value: '', label: t('periodAll') },
                      { value: 'daily', label: t('daily') },
                      { value: 'weekly', label: t('weekly') },
                      { value: 'monthly', label: t('periodMonthly') },
                      { value: 'yearly', label: t('periodYearly') },
                    ]}
                    onChange={(period) => {
                      changeFilter({ ...filter, period, from: '', to: '' })
                    }}
                  />
                </div>
              )}
              <div className={css.filterSelect}>
                <DesignSelect
                  aria-label={t('currency')}
                  value={filter.currency}
                  options={[
                    { value: '', label: t('allCurrencies') },
                    { value: 'unknown', label: t('currencyUnknown') },
                    ...(data?.options.currencies
                      .filter((value): value is string => value !== null)
                      .map(value => ({ value, label: value })) ?? []),
                  ]}
                  onChange={(currency) => {
                    changeFilter({ ...filter, currency })
                  }}
                />
              </div>
              {view !== 'budgets' && (
                <div className={css.filterSelect}>
                  <DesignSelect
                    aria-label={t('type')}
                    value={filter.type}
                    options={[
                      { value: '', label: t('allTypes') },
                      { value: 'income', label: t('income') },
                      { value: 'expense', label: t('expense') },
                    ]}
                    onChange={(type) => {
                      changeFilter({ ...filter, type })
                    }}
                  />
                </div>
              )}
            </div>
            {view !== 'budgets' && (
              <div className={css.filterPanel}>
                <label className={css.filterField}>
                  {t('category')}
                  <DesignSelect
                    aria-label={t('category')}
                    showSearch
                    value={filter.category}
                    options={[
                      { value: '', label: t('allCategories') },
                      ...[...new Set(options.map(value => value.id))].map(id => ({
                        value: id,
                        label: categoryLabel(id, t),
                      })),
                    ]}
                    onChange={(category) => {
                      changeFilter({ ...filter, category })
                    }}
                  />
                </label>
                <label className={css.filterField}>
                  {t('tags')}
                  <Input
                    aria-label={t('tags')}
                    placeholder={t('tags')}
                    value={filter.tags}
                    onChange={(event) => {
                      changeFilter({ ...filter, tags: event.target.value })
                    }}
                  />
                </label>
                <label className={css.filterField}>
                  {t('from')}
                  <DesignDatePicker
                    aria-label={t('from')}
                    value={filter.from}
                    onChange={(from) => {
                      changeFilter({ ...filter, from })
                    }}
                  />
                </label>
                <label className={css.filterField}>
                  {t('to')}
                  <DesignDatePicker
                    aria-label={t('to')}
                    value={filter.to}
                    onChange={(to) => {
                      changeFilter({ ...filter, to })
                    }}
                  />
                </label>
              </div>
            )}
          </div>
          {selected.length > 0 && view !== 'overview' && (
            <div className={css.bulk}>
              <span>{t('selectedCount', { count: selected.length })}</span>
              <Button size="sm" variant="outline" onClick={assign}>
                {t('assignCurrency')}
              </Button>
            </div>
          )}
          {importResult && (
            <div className={css.bannerNotice}>
              <InlineNotice tone="success" role="status">
                {t('importSummary', { imported: importResult.imported ?? 0, skipped: importResult.skipped ?? 0 })}
              </InlineNotice>
            </div>
          )}
          {resource.status === 'failed' && (
            <div className={css.bannerNotice}>
              <InlineNotice
                tone="danger"
                action={(
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      actions.reload()
                    }}
                  >
                    {t('refresh')}
                  </Button>
                )}
              >
                {t('loadFailed')}
              </InlineNotice>
            </div>
          )}
          <div className={css.content}>
            {!data && resource.status !== 'failed' ? (
              <ListSkeleton label={t('loading')} />
            ) : data && view === 'transactions' ? (
              data.transactions.length ? (
                <div className={css.rows}>
                  {data.transactions.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => (
                    <article
                      className={css.row}
                      key={row.id}
                      data-expense-transaction={row.id}
                      data-entity-id={row.id}
                      tabIndex={-1}
                      aria-current={located?.id === row.id ? 'true' : undefined}
                    >
                      <Checkbox
                        className={css.rowSelection}
                        checked={selected.includes(row.id)}
                        label={t('selectRecord', { name: row.description || categoryLabel(row.category, t) })}
                        onChange={(checked) => {
                          choose(row.id, checked)
                        }}
                      />
                      <div className={css.details}>
                        <h2>{row.description || categoryLabel(row.category, t)}</h2>
                        <div className={css.meta}>
                          <Tag tone={row.type === 'income' ? 'success' : 'neutral'}>{t(row.type)}</Tag>
                          <span>{categoryLabel(row.category, t)}</span>
                          <time dateTime={row.transactionDateTime}>
                            {new Date(row.transactionDateTime).toLocaleString(locale)}
                          </time>
                          {row.tags.map(tag => (
                            <Tag key={tag} tone="neutral">
                              {tag}
                            </Tag>
                          ))}
                          {!row.currency && <Tag tone="warning">{t('currencyUnknown')}</Tag>}
                        </div>
                      </div>
                      <span className={css.amount} data-type={row.type}>
                        {amount(row.amount, row.currency)}
                      </span>
                      <div className={css.actions}>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            open(transactionEditor(row))
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          tone="danger"
                          onClick={() => {
                            open({ kind: 'deleteTransaction', commandId: randomUUID() as ExpenseCommandId, entry: row })
                          }}
                        >
                          {t('remove')}
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<IconFlatListOutlineRegular size={22} />} title={t('emptyTransactions')} />
              )
            ) : data && view === 'budgets' ? (
              data.budgets.length ? (
                <div className={css.rows}>
                  {data.budgets.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => (
                    <article
                      className={css.row}
                      key={row.id}
                      data-expense-budget={row.id}
                      data-entity-id={row.id}
                      tabIndex={-1}
                      aria-current={located?.id === row.id ? 'true' : undefined}
                    >
                      <Checkbox
                        className={css.rowSelection}
                        checked={selected.includes(row.id)}
                        label={t('selectRecord', { name: categoryLabel(row.category, t) })}
                        onChange={(checked) => {
                          choose(row.id, checked)
                        }}
                      />
                      <div className={css.details}>
                        <div className={css.rowTitleLine}>
                          <h2>{categoryLabel(row.category, t)}</h2>
                          {!row.currency && <Tag tone="warning">{t('currencyUnknown')}</Tag>}
                        </div>
                        <p>
                          {t(row.period)} ·{' '}
                          {t('budgetWindow', { start: row.startDate, end: row.endDate ?? t('automaticEnd') })}
                        </p>
                        <p className={css.numericText}>
                          {t('spent')}: {amount(row.spent, row.currency)} / {amount(row.amount, row.currency)}
                        </p>
                      </div>
                      <div className={css.actions}>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            open(budgetEditor(row))
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          tone="danger"
                          onClick={() => {
                            open({ kind: 'deleteBudget', commandId: randomUUID() as ExpenseCommandId, entry: row })
                          }}
                        >
                          {t('remove')}
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<IconFlatListOutlineRegular size={22} />} title={t('emptyBudgets')} />
              )
            ) : data && view === 'overview' ? (
              <>
                <div className={css.overview} data-expense-overview>
                  {data.totals.map(group => (
                    <article className={css.card} key={group.currency ?? 'unknown'}>
                      <h2>{group.currency ?? t('currencyUnknown')}</h2>
                      <dl>
                        <dt>{t('income')}</dt>
                        <dd className={css.incomeValue}>{amount(group.income, group.currency)}</dd>
                        <dt>{t('expense')}</dt>
                        <dd>{amount(group.expense, group.currency)}</dd>
                        <dt>{t('net')}</dt>
                        <dd className={css.netValue}>{amount(group.net, group.currency)}</dd>
                      </dl>
                    </article>
                  ))}
                  {data.budgets.map(row => (
                    <article className={css.card} key={row.id} data-over-budget={row.spent > row.amount || undefined}>
                      <h2>
                        {categoryLabel(row.category, t)} · {row.currency ?? t('currencyUnknown')}
                      </h2>
                      <p className={css.help}>{t(row.period)}</p>
                      <p className={css.cardFigure}>
                        {amount(row.spent, row.currency)} / {amount(row.amount, row.currency)}
                      </p>
                      <progress
                        className={css.progress}
                        value={Math.min(row.spent, row.amount)}
                        max={row.amount}
                        aria-label={t('budgetUsage', { percent: ((row.spent / row.amount) * 100).toFixed(1) })}
                      />
                      <p className={css.help} data-budget-usage>
                        {t('budgetUsage', { percent: ((row.spent / row.amount) * 100).toFixed(1) })}
                        {row.spent > row.amount && ` · ${t('budgetExceeded')}`}
                      </p>
                    </article>
                  ))}
                </div>
                {!data.totals.length && !data.budgets.length && (
                  <EmptyState icon={<IconFlatListOutlineRegular size={22} />} title={t('emptyOverview')} />
                )}
                <div className={css.statementRow}>
                  <span className={css.help}>{t('statementMonth', { month: data.statementMonth })}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const year = Number(data.statementMonth.slice(0, 4))
                      const month = Number(data.statementMonth.slice(5, 7))
                      changeFilter({
                        ...filter,
                        period: '',
                        from: `${data.statementMonth}-01`,
                        to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
                      })
                    }}
                  >
                    {t('showStatement')}
                  </Button>
                </div>
              </>
            ) : null}
          </div>
          {data && view !== 'overview' && (
            <footer className={css.footer}>
              <span className={css.pageSummary}>{t('pageInfo', { page: currentPage, pages, count: rows.length })}</span>
              <div className={css.pageSizeField}>
                <DesignSelect
                  aria-label={t('pageSize')}
                  size="small"
                  value={String(pageSize)}
                  options={[20, 50, 100].map(size => ({ value: String(size), label: String(size) }))}
                  onChange={(next) => {
                    setPageSize(Number(next))
                    setPage(1)
                  }}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={currentPage <= 1}
                onClick={() => {
                  setPage(currentPage - 1)
                }}
              >
                {t('previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={currentPage >= pages}
                onClick={() => {
                  setPage(currentPage + 1)
                }}
              >
                {t('next')}
              </Button>
            </footer>
          )}
        </div>
      </div>
      <ExpenseEditorDialog t={t} editor={editor} busy={busy} pending={pending} error={error}
        actions={actions} execute={props.execute} options={options} locale={locale} />
      {importer && (
        <ImportBills
          execute={props.execute}
          preview={props.preview}
          t={t}
          locale={locale}
          options={options}
          maxFileBytes={data?.limits.maxImportFileBytes}
          state={importer}
          actions={actions}
        />
      )}
    </section>
  )
}
