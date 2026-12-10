/** Human review of server-owned statement rows before an idempotent import. */
import { useState } from 'react'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import { Button, Checkbox, DesignSelect, InlineNotice, Input, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ExpenseCommand, TransactionType } from '@deepseek-ai/dsh-true-north-expense/types'
import type { ExpenseActions } from './types.ts'
import type { BillReview, BillReviewActions } from './store.ts'
import { CategoryField } from './Fields.tsx'
import { money } from './format.ts'
import css from './ExpensePage.module.css'

type Props = Pick<ExpenseActions, 'execute' | 'preview'> &
  Pick<PropsLocale<'trueNorthExpense'>, 't'> & {
    locale: string
    options: { id: string; type: TransactionType }[]
    maxFileBytes: number | undefined
    state: BillReview
    actions: BillReviewActions
  }

/**
 * Preview statement files and submit only reviewed server row identities.
 * @param props - Native actions, ledger categories and localized form reasonKeys.
 * @returns a modal retaining the exact submission after an unconfirmed result.
 */
export function ImportBills({ execute, preview, t, locale, options, maxFileBytes, state, actions }: Props) {
  const { source, bundle, selected, overrides, page, busy, pending, error } = state
  const [file, setFile] = useState<File>()
  const [batchType, setBatchType] = useState<TransactionType>('expense')
  const [batchCategory, setBatchCategory] = useState('')
  const setSource = actions.billSource
  const setSelected = actions.billSelect
  const setOverrides = actions.billOverrides
  const setPage = actions.billPage
  const setBusy = actions.billBusy
  const setError = actions.billError
  const locked = busy || pending !== undefined
  const close = (): void => {
    if (!locked) actions.closeImport()
  }
  const parse = async (): Promise<void> => {
    if (!file || locked) return
    setError(undefined)
    if (!file.size || (maxFileBytes !== undefined && file.size > maxFileBytes)) {
      setError('importSize')
      return
    }
    setBusy(true)
    try {
      const result = await preview({
        source,
        fileName: file.name,
        data: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
      })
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
      actions.billBundle({ fileName: file.name, source, value: result.value })
    } catch (_error) {
      setError('importContent')
    } finally {
      setBusy(false)
    }
  }
  const submit = async (): Promise<void> => {
    if (!bundle || busy) return
    const submission = pending ?? {
      id: state.commandId,
      command: {
        kind: 'importBill',
        input: { previewId: bundle.value.previewId, selectedRowIds: selected, overrides },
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
  const batchRows = rows.filter(row => selectedIds.has(row.rowId) && (row.state === 'ready' || row.state === 'review'))
  const batchCategoryAvailable = options.some(option => option.id === batchCategory && option.type === batchType)
  const pages = Math.max(1, Math.ceil(rows.length / 50))
  return (
    <Modal
      open
      title={t('importBills')}
      closeLabel={t('close')}
      onClose={close}
      className={css.importDialog ?? ''}
      contentClassName={css.dialogContent ?? ''}
    >
      <div className={css.import}>
        <fieldset disabled={locked}>
          <label>
            {t('source')}
            <DesignSelect
              aria-label={t('source')}
              disabled={locked}
              value={source}
              options={[
                { value: 'alipay', label: t('alipay') },
                { value: 'wechat', label: t('wechat') },
              ]}
              onChange={(next) => {
                setSource(next === 'wechat' ? 'wechat' : 'alipay')
              }}
            />
          </label>
          <label>
            {t('chooseFile')}
            <Input
              type="file"
              accept=".csv,.xlsx"
              onChange={(event) => {
                setFile(event.target.files?.[0])
              }}
            />
          </label>
          <p className={css.help}>{t('fileHelp')}</p>
          <Button
            variant="outline"
            disabled={!file}
            onClick={() => {
              void parse()
            }}
          >
            {t('previewBill')}
          </Button>
        </fieldset>
        {bundle && (
          <>
            <p className={css.help}>
              {t('previewing', { file: bundle.fileName })} · {t(bundle.source)}
              <br />
              {t('expires', { time: new Date(bundle.value.expiresAt).toLocaleString(locale) })}
            </p>
            <p className={css.help}>{t('specialHelp')}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => {
                setSelected(rows.filter(row => row.state === 'ready').map(row => row.rowId))
              }}
            >
              {t('selectReady')}
            </Button>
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
              <Button size="sm" variant="outline" disabled={locked || !batchRows.length || !batchCategoryAvailable} onClick={() => {
                if (locked || !batchCategoryAvailable) return
                const next = { ...overrides }
                for (const row of batchRows) next[row.rowId] = { type: batchType, category: batchCategory }
                setOverrides(next)
              }}>{t('applyClassification')}</Button>
            </fieldset>
            <div className={css.importRows} aria-busy={busy}>
              {rows.slice((page - 1) * 50, page * 50).map((row) => {
                const override = overrides[row.rowId] ?? {}
                const type = override.type ?? (row.state === 'ready' ? row.transaction.type : undefined)
                const category = override.category ?? (row.state === 'ready' ? row.transaction.category : '')
                return (
                  <article key={row.rowId} className={css.importRow} data-bill-row={row.rowId}>
                    <Checkbox
                      className={css.rowSelection}
                      label={t('selectRecord', { name: row.transaction.description })}
                      checked={selected.includes(row.rowId)}
                      disabled={locked || row.state === 'invalid' || row.state === 'duplicate'}
                      onChange={(checked) => {
                        setSelected(checked ? [...selected, row.rowId] : selected.filter(id => id !== row.rowId))
                      }}
                    />
                    <div className={css.importRowInfo}>
                      <p>
                        {row.transaction.description} ·{' '}
                        {money(row.transaction.amount, row.transaction.currency ?? null, locale)}
                      </p>
                      <p className={css.help}>
                        {row.transaction.transactionDateTime &&
                          new Date(row.transaction.transactionDateTime).toLocaleString(locale)}{' '}
                        · {row.counterparty}
                        <br />
                        {row.externalId}
                      </p>
                      <p>
                        <Tag tone={row.state === 'ready' ? 'success' : row.state === 'review' ? 'warning' : row.state === 'invalid' ? 'danger' : 'neutral'}>
                          {t(row.state)}
                        </Tag>
                        {row.reason && row.reason !== 'duplicate' && ` · ${t(row.reason)}`}
                      </p>
                      {(row.state === 'review' || row.state === 'ready') && (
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
                                  const nextType =
                                    next === 'income' ? 'income' : next === 'expense' ? 'expense' : undefined
                                  setOverrides({
                                    ...overrides,
                                    [row.rowId]: nextType
                                      ? {
                                        type: nextType,
                                        ...(row.state === 'ready'
                                          ? { category: nextType === 'income' ? 'other_income' : 'other_expense' }
                                          : {}),
                                      }
                                      : {},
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
                    </div>
                  </article>
                )
              })}
            </div>
            <div className={css.actions}>
              <span>{t('pageInfo', { page, pages, count: rows.length })}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => {
                  setPage(page - 1)
                }}
              >
                {t('previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= pages}
                onClick={() => {
                  setPage(page + 1)
                }}
              >
                {t('next')}
              </Button>
            </div>
            <p className={css.help}>{t('selectedRows', { count: selected.length })}</p>
          </>
        )}
        {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
        <div className={css.formActions}>
          <Button variant="outline" disabled={locked} onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !bundle || !selected.length}
            onClick={() => {
              void submit()
            }}
          >
            {t(pending ? 'retry' : 'importSelected')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
