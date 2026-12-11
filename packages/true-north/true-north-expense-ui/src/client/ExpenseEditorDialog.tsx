/** Editor draft builders, command encoders, and shared modal dialog for Expense ledger records. */
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  Button,
  DesignDatePicker,
  DesignDateTimePicker,
  DesignSelect,
  InlineNotice,
  Input,
  Modal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  ExpenseBudget,
  ExpenseCommand,
  ExpenseCommandId,
  ExpenseSnapshot,
  ExpenseTransaction,
} from '@deepseek-ai/dsh-true-north-expense/types'
import { CategoryField, CurrencyField } from './Fields.tsx'
import { categoryLabel, localDateTime, money } from './format.ts'
import type { ExpenseLocaleKey } from './locales.ts'
import type { ExpenseEditor as Editor } from './model.ts'
import type { createExpenseStore, ExpenseEditorState } from './store.ts'
import type { ExpenseActions } from './types.ts'
import css from './ExpensePage.module.css'

/**
 * Create a new or editing transaction form draft.
 * @param entry - Existing transaction when editing; omitted when creating.
 * @returns draft editor state with a fresh command identity.
 */
export function transactionEditor(entry?: ExpenseTransaction): Editor {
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

/**
 * Create a new or editing budget form draft.
 * @param entry - Existing budget when editing; omitted when creating.
 * @returns draft editor state with a fresh command identity.
 */
export function budgetEditor(entry?: ExpenseBudget): Editor {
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

type StoreActions = PropsStore<ReturnType<typeof createExpenseStore>>['actions']

/** Props accepted by {@link ExpenseEditorDialog}. */
export type LedgerEditorProps = ExpenseEditorState &
  PropsLocale<'trueNorthExpense'> & {
    actions: Pick<StoreActions, 'begin' | 'close' | 'edit' | 'invalid' | 'settled' | 'uncertain'>
    execute: ExpenseActions['execute']
    options: ExpenseSnapshot['options']['categories']
    locale: string
    onSaved?: () => void
  }

/**
 * Shared modal dialog for creating, editing, deleting, or assigning currencies to Expense records.
 * @param props - Active editor state, category options, and durable command executor.
 * @returns modal form dialog.
 */
export function ExpenseEditorDialog({
  actions,
  editor,
  busy,
  pending,
  error,
  execute,
  options,
  locale,
  onSaved,
  t,
}: LedgerEditorProps) {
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
