/** Native personal-ledger views and explicit user command forms. */
import { useEffect, useRef, useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  AccentSurface,
  Button,
  DesignDatePicker,
  DesignSelect,
  IconLayersOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  PanelHeader,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  InjectFace,
  PropsLocale,
  PropsRenderFactories,
  PropsRuntime,
  PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
import type { CurrencyAssignment, ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import { budgetEditor, ExpenseEditorDialog, transactionEditor } from './ExpenseEditorDialog.tsx'
import { ExpenseBudgetsView, ExpenseOverviewView, ExpenseTransactionsView } from './ExpenseViews.tsx'
import { Assets } from './Assets.tsx'
import { Rules } from './Rules.tsx'
import { categoryLabel, money } from './format.ts'
import { ImportBills } from './ImportBills.tsx'
import { expenseLocation, type createExpenseStore } from './store.ts'
import type { ExpenseActions } from './types.ts'
import css from './ExpensePage.module.css'

type Props = PropsRuntime<'main'> &
  PropsRenderFactories &
  PropsLocale<'trueNorthExpense'> &
  InjectFace<ExpenseActions> &
  PropsStore<ReturnType<typeof createExpenseStore>>

type WorkbenchProps = PropsRuntime<'trueNorth.workbench.recordActions'> &
  PropsLocale<'trueNorthExpense'> &
  InjectFace<Pick<ExpenseActions, 'execute' | 'hooks'>> &
  PropsStore<ReturnType<typeof createExpenseStore>>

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
  const ownsEditor =
    (editor?.kind === 'transaction' || editor?.kind === 'budget') && editor.entry?.id === String(target.id)
  if (!transaction && !budget && !ownsEditor) return null
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={state.pending !== undefined || state.busy}
        onClick={() => {
          if (signal.aborted) return
          if (transaction) actions.open(transactionEditor(transaction))
          else if (budget) actions.open(budgetEditor(budget))
        }}
      >
        {t(target.collection === 'transactions' ? 'editTransaction' : 'editBudget')}
      </Button>
      <ExpenseEditorDialog
        {...state}
        editor={visible && ownsEditor ? editor : undefined}
        t={t}
        actions={actions}
        execute={props.execute}
        common={snapshot?.rules?.common}
        currencies={snapshot?.options.currencies ?? []}
        funds={snapshot?.assets?.funds ?? []}
        options={snapshot?.options.categories ?? []}
        locale={locale}
        onSaved={() => {
          if (!signal.aborted) void reload()
        }}
      />
    </>
  )
}

/** @param props - Native sidebar icon size. @returns the existing list glyph used for the ledger. */
export function ExpenseIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconLayersOutlineRegular size={size} />
}

/**
 * Render transaction, budget and overview data from one native resource.
 * @param props - Ledger resources, localized labels and explicit user actions.
 * @returns the ledger with versioned command forms and reviewed imports.
 */
export function ExpensePage(props: Props) {
  const { t, actions } = props
  const [expanded, setExpanded] = useState(false)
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
  if (filter.fund) query.set('fund', filter.fund)
  if (filter.category) query.append('category', filter.category)
  for (const tag of filter.tags
    .split(/[,，]/u)
    .map(value => value.trim())
    .filter(Boolean))
    query.append('tag', tag)
  const resource = props.useResource<'true-north-expense'>(`dsh-resource://true-north-expense/snapshot?${query}`)
  const data = resource.value
  const assets = view === 'assets' || view === 'accounts'
  const funds = data?.assets?.funds ?? []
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
  async function retryAsset() {
    if (busy || editor || !pending) return
    actions.begin(pending)
    try {
      const response = await props.execute(pending.command, pending.id)
      if (response.ok) actions.settled(pending.id, response.value)
      else actions.uncertain(pending.id)
    } catch (_error) {
      actions.uncertain(pending.id)
    }
  }
  const amount = (value: number, currency: string | null): string => money(value, currency, locale)
  const options = data?.options.categories ?? []
  const changeFilter = actions.filter
  const advancedCount = [filter.category, filter.tags.trim(), filter.from, filter.to].filter(Boolean).length
  if (importer)
    return (
      <AccentSurface className={css.page} accent="gold" ref={container} aria-label={t('title')}>
        <ImportBills
          settings={data?.rules}
          execute={props.execute}
          preview={props.preview}
          t={t}
          locale={locale}
          funds={funds}
          options={options}
          maxFileBytes={data?.limits.maxImportFileBytes}
          state={importer}
          actions={actions}
        />
      </AccentSurface>
    )
  return (
    <AccentSurface ref={container} className={css.page} accent="gold" aria-label={t('title')}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={t('title')}
        actions={
          <>
            {(view === 'transactions' || view === 'assets') && (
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
                    open(transactionEditor(undefined, data?.rules?.currency))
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
                  open(budgetEditor(undefined, data?.rules?.currency))
                }}
              >
                {t('addBudget')}
              </Button>
            )}
          </>
        }
        tabs={
          <nav className={css.viewTabs} aria-label={t('views')}>
            {(['assets', 'accounts', 'transactions', 'budgets', 'overview', 'rules'] as const).map(key => (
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
        }
      />
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          {!assets && view !== 'rules' && (
            <div className={css.filters} data-statistics={view === 'overview' || undefined}>
              <div className={css.filterRow}>
                {view !== 'budgets' && funds.length > 0 && (
                  <DesignSelect
                    aria-label={t('fund')}
                    value={filter.fund ?? ''}
                    options={[
                      { value: '', label: t('allFunds') },
                      { value: 'unassigned', label: t('unassigned') },
                      ...funds.map(f => ({
                        value: f.id,
                        label: [f.name, f.institution, f.currency].filter(Boolean).join(' · '),
                      })),
                    ]}
                    onChange={(fund) =>{  changeFilter({ ...filter, fund }) }}
                  />
                )}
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
                {view === 'overview' && (
                  <Button variant="outline" className={css.neutralAction} aria-expanded={expanded} onClick={() =>{  setExpanded(!expanded) }}>
                    {t('moreFilters')}{advancedCount > 0 && ` (${advancedCount})`}
                  </Button>
                )}
              </div>
              {view !== 'budgets' && (view !== 'overview' || expanded) && (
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
          )}
          {selected.length > 0 && view !== 'rules' && view !== 'overview' && (
            <div className={css.bulk}>
              <span>{t('selectedCount', { count: selected.length })}</span>
              {data && view === 'transactions' && funds.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>{
                    open({
                      kind: 'fund',
                      currencies: [
                        ...new Set(data.transactions.filter(r => selected.includes(r.id)).map(r => r.currency)),
                      ],
                      commandId: brandString<ExpenseCommandId>(randomUUID()),
                      input: {
                        kind: 'assignFund',
                        accountId: null,
                        records: data.transactions
                          .filter(r => selected.includes(r.id))
                          .map(r => ({ id: r.id, expectedRevision: r.revision })),
                      },
                    }) }
                  }
                >
                  {t('applyFunds')}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={assign}>
                {t('assignCurrency')}
              </Button>
            </div>
          )}
          {!editor && pending && !busy && (
            <InlineNotice
              tone="danger"
              action={
                <Button size="sm" variant="outline" onClick={() => void retryAsset()}>
                  {t('retry')}
                </Button>
              }
            >
              {t('resultUnknown')}
            </InlineNotice>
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
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      actions.reload()
                    }}
                  >
                    {t('refresh')}
                  </Button>
                }
              >
                {t('loadFailed')}
              </InlineNotice>
            </div>
          )}
          <div className={css.content}>
            {!data && resource.status !== 'failed' ? (
              <ListSkeleton label={t('loading')} />
            ) : data && view === 'rules' && !data.rules ? (
              <InlineNotice tone="warning">{t('rulesRestart')}</InlineNotice>
            ) : data && view === 'rules' && data.rules ? (
              <Rules
                settings={data.rules}
                funds={funds}
                options={options}
                execute={props.execute}
                preview={props.preview}
                t={t}
              />
            ) : data && assets && !editor && pending && !busy ? null : data && assets ? (
              <Assets
                pageSize={pageSize}
                actions={actions}
                common={data.rules?.common}
                defaultCode={data.rules?.currency}
                currencies={data.options.currencies}
                book={data.assets ?? { funds: [], moves: [], totals: [], history: [] }}
                accounts={view === 'accounts'}
                t={t}
                locale={locale}
                execute={props.execute}
              />
            ) : data && view === 'transactions' ? (
              <ExpenseTransactionsView
                data={data}
                currentPage={currentPage}
                pageSize={pageSize}
                locatedId={located?.id}
                selected={selected}
                locale={locale}
                amount={amount}
                choose={choose}
                open={open}
                t={t}
              />
            ) : data && view === 'budgets' ? (
              <ExpenseBudgetsView
                data={data}
                currentPage={currentPage}
                pageSize={pageSize}
                locatedId={located?.id}
                selected={selected}
                amount={amount}
                choose={choose}
                open={open}
                t={t}
              />
            ) : data && view === 'overview' ? (
              <ExpenseOverviewView locale={locale} data={data} filter={filter} amount={amount} changeFilter={changeFilter} t={t} />
            ) : null}
          </div>
          {data && !assets && view !== 'rules' && view !== 'overview' && (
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
      <ExpenseEditorDialog
        t={t}
        editor={editor}
        busy={busy}
        pending={pending}
        error={error}
        actions={actions}
        execute={props.execute}
        common={data?.rules?.common}
        currencies={data?.options.currencies ?? []}
        funds={funds}
        options={options}
        locale={locale}
      />
    </AccentSurface>
  )
}
