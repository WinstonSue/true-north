/** Mobile Expense page: ledger, quick entry/edit BottomSheet, category budgets, and asset accounts. */
import { useMemo, useRef, useState } from 'react'
import { FinanceTools } from './FinanceTools.tsx'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ExpenseCommand,
  ExpenseBudget,
  BudgetInput,
  ExpenseCommandId,
  ExpenseTransaction,
  TransactionType,
} from '@deepseek-ai/dsh-true-north-expense/types'
import { useMobileApp, useMobileResource, useMobileRuntime } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  SearchInput,
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconExpense, IconPlus } from '../../ui/Icons.tsx'

function newExpenseCommandId(): ExpenseCommandId {
  return brandString<ExpenseCommandId>(`mob-exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

function formatMoney(amount: number, currency: string | null): string {
  const code = currency || 'CNY'
  return `${code} ${amount.toFixed(2)}`
}

export function ExpensePage({
  initialSubTab = 'ledger',
  autoCreate = false,
}: {
  readonly initialSubTab?: 'ledger' | 'budgets' | 'assets' | undefined
  readonly autoCreate?: boolean | undefined
}) {
  const { t, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const { pop } = useMobileNavigation()

  const [subTab, setSubTab] = useState<'ledger' | 'budgets' | 'assets'>(initialSubTab)
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all')
  const attempts = useRef(new Map<string, ReturnType<typeof newExpenseCommandId>>())
  const [busy, setBusy] = useState(false)

  // Add/Edit Transaction sheet
  const [budgetDraft, setBudgetDraft] = useState<{ record?: ExpenseBudget; input: BudgetInput } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(autoCreate)
  const [editingTx, setEditingTx] = useState<ExpenseTransaction | null>(null)
  const [txType, setTxType] = useState<TransactionType>('expense')
  const [txAmount, setTxAmount] = useState('')
  const [txCurrency, setTxCurrency] = useState('CNY')
  const [txCategory, setTxCategory] = useState(autoCreate ? 'food' : '')
  const [txDesc, setTxDesc] = useState('')

  const resourceAddress = useMemo(() => {
    const params = new URLSearchParams()
    if (query.trim()) params.set('q', query.trim())
    if (typeFilter !== 'all') params.set('type', typeFilter)
    const qs = params.toString()
    return `dsh-resource://true-north-expense/ledger${qs ? `?${qs}` : ''}` as const
  }, [query, typeFilter])

  const snap = useMobileResource('true-north-expense', resourceAddress)
  const data = snap.value

  const execute = async (command: ExpenseCommand): Promise<boolean> => {
    if (!runtime) return false
    setBusy(true)
    try {
      const key = JSON.stringify(command)
      const request = attempts.current.get(key) ?? newExpenseCommandId()
      attempts.current.set(key, request)
      const res = await runtime.ctx.remote.trueNorthExpense.execute(command, request)
      if (!res.ok) throw new Error(res.error.message)
      attempts.current.delete(key)
      if (res.value.status === 'rejected') throw new Error(res.value.code)
      if (res.value.status === 'notFound') throw new Error(t('noData'))
      if (res.value.status === 'conflict') throw new Error(t('recordConflict'))
      return true
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
      return false
    } finally {
      setBusy(false)
    }
  }

  const openNewTx = (): void => {
    setEditingTx(null)
    setTxType('expense')
    setTxAmount('')
    setTxCurrency('CNY')
    setTxCategory(data?.options.categories.find(c => c.type === 'expense')?.id ?? 'food')
    setTxDesc('')
    setSheetOpen(true)
  }

  const openEditTx = (tx: ExpenseTransaction): void => {
    setEditingTx(tx)
    setTxType(tx.type)
    setTxAmount(String(tx.amount))
    setTxCurrency(tx.currency ?? 'CNY')
    setTxCategory(tx.category)
    setTxDesc(tx.description)
    setSheetOpen(true)
  }

  const handleSaveTx = async (): Promise<void> => {
    const amount = Number(txAmount)
    if (!Number.isFinite(amount) || amount <= 0 || !txCategory.trim()) return
    const ok = editingTx
      ? await execute({
        kind: 'updateTransaction',
        id: editingTx.id,
        expectedRevision: editingTx.revision,
        input: {
          type: txType,
          amount,
          currency: txCurrency.trim() || 'CNY',
          category: txCategory.trim(),
          description: txDesc.trim(),
        },
      })
      : await execute({
        kind: 'createTransaction',
        input: {
          type: txType,
          amount,
          currency: txCurrency.trim() || 'CNY',
          category: txCategory.trim(),
          description: txDesc.trim(),
        },
      })
    if (ok) {
      setSheetOpen(false)
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  const handleDeleteTx = async (): Promise<void> => {
    if (!editingTx) return
    const ok = await execute({
      kind: 'deleteTransaction',
      id: editingTx.id,
      expectedRevision: editingTx.revision,
    })
    if (ok) {
      setSheetOpen(false)
      pushToast(t('settingsDeletedToast'), 'success')
    }
  }

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent="gold">
      <TopBar
        title={t('hubExpense')}
        onBack={pop}
        right={
          <button type="button" className="tnm-icon-btn" aria-label={t('expenseNewTx')} onClick={openNewTx}>
            <IconPlus size={20} />
          </button>
        }
      />

      <div className="tnm-scroll">
        <div className="tnm-stack">
          <SegmentedControl
            value={subTab}
            options={[
              { value: 'ledger', label: t('expenseTabLedger') },
              { value: 'budgets', label: t('expenseTabBudgets') },
              { value: 'assets', label: t('expenseTabAssets') },
            ]}
            onChange={setSubTab}
          />

          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}

          {snap.status === 'loading' && !data ? (
            <SkeletonList count={4} />
          ) : data ? (
            <>
              {subTab !== 'budgets' && (
                <FinanceTools execute={execute} data={data} busy={busy} assets={subTab === 'assets'} />
              )}
              {subTab === 'ledger' ? (
                <div className="tnm-stack">
                  {data.totals.length > 0 ? (
                    <div className="tnm-card tnm-stack">
                      {data.totals.map((total, idx) => (
                        <div key={total.currency ?? `unknown-${String(idx)}`} className="tnm-row-between">
                          <span className="tnm-title-md">{total.currency ?? '—'}</span>
                          <div className="tnm-row-wrap">
                            <Badge tone="success">+{total.income.toFixed(2)}</Badge>
                            <Badge tone="danger">-{total.expense.toFixed(2)}</Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <SearchInput value={query} placeholder={t('search')} onChange={setQuery} />

                  <SegmentedControl
                    value={typeFilter}
                    options={[
                      { value: 'all', label: t('all') },
                      { value: 'expense', label: t('expenseTypeExpense') },
                      { value: 'income', label: t('expenseTypeIncome') },
                    ]}
                    onChange={setTypeFilter}
                  />

                  {data.transactions.length === 0 ? (
                    <EmptyState icon={<IconExpense size={22} />} title={t('noData')} />
                  ) : (
                    data.transactions.map(tx => (
                      <button
                        key={tx.id}
                        type="button"
                        className="tnm-card tnm-card-interactive"
                        onClick={() => {
                          openEditTx(tx)
                        }}
                      >
                        <div className="tnm-row-between">
                          <div style={{ minWidth: 0 }}>
                            <div className="tnm-title-md">{tx.description || tx.category}</div>
                            <div className="tnm-meta tnm-tabular">
                              {tx.category} · {tx.transactionDateTime.slice(0, 10)}
                            </div>
                          </div>
                          <span
                            className="tnm-title-md tnm-tabular"
                            style={{ color: tx.type === 'income' ? 'var(--tnm-success)' : 'var(--tnm-ink)' }}
                          >
                            {tx.type === 'income' ? '+' : '-'}
                            {formatMoney(tx.amount, tx.currency)}
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              ) : null}

              {subTab === 'budgets' ? (
                <div className="tnm-stack">
                  <Button
                    onClick={() => {
                      const now = new Date()
                      setBudgetDraft({
                        input: {
                          category: '',
                          amount: 0,
                          period: 'monthly',
                          startDate:
                            String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-01',
                        },
                      })
                    }}
                  >
                    {t('create')} · {t('expenseTabBudgets')}
                  </Button>
                  {data.budgets.length === 0 ? (
                    <EmptyState icon={<IconExpense size={22} />} title={t('expenseNoBudgets')} />
                  ) : (
                    data.budgets.map((budget) => {
                      const ratio =
                        budget.amount > 0 ? Math.min(100, Math.round((budget.spent / budget.amount) * 100)) : 0
                      const over = budget.spent > budget.amount
                      return (
                        <div key={budget.id} className="tnm-card tnm-stack">
                          <div className="tnm-row-between">
                            <span className="tnm-title-md">{budget.category}</span>
                            <Button
                              size="sm"
                              onClick={() => {
                                const { category, amount, currency, period, startDate, endDate } = budget
                                setBudgetDraft({
                                  record: budget,
                                  input: { category, amount, currency, period, startDate, endDate },
                                })
                              }}
                            >
                              {t('edit')}
                            </Button>
                            <Badge tone={over ? 'danger' : 'accent'}>{String(ratio)}%</Badge>
                          </div>
                          <div className="tnm-progress-track">
                            <div
                              className="tnm-progress-fill"
                              data-over={over ? 'true' : undefined}
                              style={{ width: `${String(ratio)}%` }}
                            />
                          </div>
                          <div className="tnm-row-between">
                            <span className="tnm-meta tnm-tabular">{formatMoney(budget.spent, budget.currency)}</span>
                            <span className="tnm-meta tnm-tabular">{formatMoney(budget.amount, budget.currency)}</span>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              ) : null}

              {subTab === 'assets' ? (
                <div className="tnm-stack">
                  {!data.assets || data.assets.funds.length === 0 ? (
                    <EmptyState icon={<IconExpense size={22} />} title={t('expenseNoAssets')} />
                  ) : (
                    data.assets.funds.map(fund => (
                      <div key={fund.id} className="tnm-card tnm-row-between">
                        <div>
                          <div className="tnm-title-md">{fund.name}</div>
                          <div className="tnm-meta">{fund.kind}</div>
                        </div>
                        <span className="tnm-title-md tnm-tabular">{formatMoney(fund.balance, fund.currency)}</span>
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <BottomSheet open={!!budgetDraft} title={t('expenseTabBudgets')} onClose={() => setBudgetDraft(null)}>
        {budgetDraft && (
          <div className="tnm-stack">
            <SegmentedControl
              options={[
                { value: 'monthly', label: t('budgetMonthly') },
                { value: 'yearly', label: t('budgetYearly') },
              ]}
              value={budgetDraft.input.period}
              onChange={period => setBudgetDraft({ ...budgetDraft, input: { ...budgetDraft.input, period } })}
            />
            <label>
              {t('expenseCategory')}
              <input
                className="tnm-input"
                value={budgetDraft.input.category}
                onChange={e =>
                  setBudgetDraft({ ...budgetDraft, input: { ...budgetDraft.input, category: e.target.value } })
                }
              />
            </label>
            <label>
              {t('expenseAmount')}
              <input
                className="tnm-input"
                type="number"
                min="0"
                step="0.01"
                value={budgetDraft.input.amount || ''}
                onChange={e =>
                  setBudgetDraft({ ...budgetDraft, input: { ...budgetDraft.input, amount: Number(e.target.value) } })
                }
              />
            </label>
            <label>
              {t('expenseDate')}
              <input
                className="tnm-input"
                type="date"
                value={budgetDraft.input.startDate}
                onChange={e =>
                  setBudgetDraft({ ...budgetDraft, input: { ...budgetDraft.input, startDate: e.target.value } })
                }
              />
            </label>
            <Button
              disabled={
                busy ||
                !budgetDraft.input.category.trim() ||
                budgetDraft.input.amount <= 0 ||
                !budgetDraft.input.startDate
              }
              onClick={() => {
                const { record, input } = budgetDraft
                void execute(
                  record
                    ? { kind: 'updateBudget', id: record.id, expectedRevision: record.revision, input }
                    : { kind: 'createBudget', input },
                ).then((ok) => {
                  if (ok) setBudgetDraft(null)
                })
              }}
            >
              {t('save')}
            </Button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet
        open={sheetOpen}
        title={editingTx ? t('edit') : t('expenseNewTx')}
        onClose={() => {
          setSheetOpen(false)
        }}
        footer={
          <>
            {editingTx ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => {
                  void handleDeleteTx()
                }}
              >
                {t('delete')}
              </Button>
            ) : null}
            <Button
              block
              variant="primary"
              disabled={busy || !txAmount || !txCategory.trim()}
              onClick={() => {
                void handleSaveTx()
              }}
            >
              {t('save')}
            </Button>
          </>
        }
      >
        <div className="tnm-stack">
          <SegmentedControl
            value={txType}
            options={[
              { value: 'expense', label: t('expenseTypeExpense') },
              { value: 'income', label: t('expenseTypeIncome') },
            ]}
            onChange={setTxType}
          />
          <div className="tnm-field">
            <label className="tnm-label">{t('expenseAmount')}</label>
            <input
              type="number"
              inputMode="decimal"
              className="tnm-input"
              value={txAmount}
              onChange={(event) => {
                setTxAmount(event.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('expenseCurrency')}</label>
            <input
              type="text"
              className="tnm-input"
              value={txCurrency}
              onChange={(event) => {
                setTxCurrency(event.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('expenseCategory')}</label>
            <input
              type="text"
              className="tnm-input"
              value={txCategory}
              onChange={(event) => {
                setTxCategory(event.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('expenseNote')}</label>
            <input
              type="text"
              className="tnm-input"
              value={txDesc}
              onChange={(event) => {
                setTxDesc(event.target.value)
              }}
            />
          </div>
        </div>
      </BottomSheet>
    </div>
  )
}
