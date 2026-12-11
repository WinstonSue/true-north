/** Transactions, budgets, and overview content views for the Expense ledger page. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Checkbox, EmptyState, IconFlatListOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ExpenseCommandId, ExpenseSnapshot } from '@deepseek-ai/dsh-true-north-expense/types'
import { budgetEditor, transactionEditor } from './ExpenseEditorDialog.tsx'
import { categoryLabel } from './format.ts'
import type { ExpenseEditor } from './model.ts'
import type { ExpenseFilter } from './store.ts'
import css from './ExpensePage.module.css'

/**
 * Render the paginated transaction rows or empty state.
 * @param props - Snapshot data, pagination slice, selection state, and editor opener.
 * @returns transactions list view.
 */
export function ExpenseTransactionsView({
  data,
  currentPage,
  pageSize,
  locatedId,
  selected,
  locale,
  amount,
  choose,
  open,
  t,
}: PropsLocale<'trueNorthExpense'> & {
  data: ExpenseSnapshot
  currentPage: number
  pageSize: number
  locatedId: string | undefined
  selected: readonly string[]
  locale: string
  amount: (value: number, currency: string | null) => string
  choose: (id: string, checked: boolean) => void
  open: (editor: ExpenseEditor) => void
}) {
  if (!data.transactions.length) {
    return <EmptyState icon={<IconFlatListOutlineRegular size={22} />} title={t('emptyTransactions')} />
  }
  return (
    <div className={css.rows}>
      {data.transactions.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => (
        <article
          className={css.row}
          key={row.id}
          data-expense-transaction={row.id}
          data-entity-id={row.id}
          tabIndex={-1}
          aria-current={locatedId === row.id ? 'true' : undefined}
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
              <time dateTime={row.transactionDateTime}>{new Date(row.transactionDateTime).toLocaleString(locale)}</time>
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
  )
}

/**
 * Render the paginated budget rows or empty state.
 * @param props - Snapshot data, pagination slice, selection state, and editor opener.
 * @returns budgets list view.
 */
export function ExpenseBudgetsView({
  data,
  currentPage,
  pageSize,
  locatedId,
  selected,
  amount,
  choose,
  open,
  t,
}: PropsLocale<'trueNorthExpense'> & {
  data: ExpenseSnapshot
  currentPage: number
  pageSize: number
  locatedId: string | undefined
  selected: readonly string[]
  amount: (value: number, currency: string | null) => string
  choose: (id: string, checked: boolean) => void
  open: (editor: ExpenseEditor) => void
}) {
  if (!data.budgets.length) {
    return <EmptyState icon={<IconFlatListOutlineRegular size={22} />} title={t('emptyBudgets')} />
  }
  return (
    <div className={css.rows}>
      {data.budgets.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => (
        <article
          className={css.row}
          key={row.id}
          data-expense-budget={row.id}
          data-entity-id={row.id}
          tabIndex={-1}
          aria-current={locatedId === row.id ? 'true' : undefined}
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
  )
}

/**
 * Render currency totals, budget progress cards, and the monthly statement shortcut.
 * @param props - Snapshot data, currency formatter, and filter update handler.
 * @returns overview cards view.
 */
export function ExpenseOverviewView({
  data,
  filter,
  amount,
  changeFilter,
  t,
}: PropsLocale<'trueNorthExpense'> & {
  data: ExpenseSnapshot
  filter: ExpenseFilter
  amount: (value: number, currency: string | null) => string
  changeFilter: (filter: ExpenseFilter) => void
}) {
  return (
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
  )
}
