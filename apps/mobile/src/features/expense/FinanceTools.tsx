import { useState } from 'react'
import { en, zh, reviewChoices } from '@deepseek-ai/dsh-true-north-client-core/expense'
import type {
  ExpenseCommand,
  ExpenseSnapshot,
  Fund,
  FundDetails,
  BillPreview,
  BillSource,
  BillRules,
} from '@deepseek-ai/dsh-true-north-expense/types'
import { useDomainTranslator, useMobileApp, useMobileRuntime } from '../../runtime/app-controller.tsx'
import { Button, BottomSheet, SegmentedControl } from '../../ui/Components.tsx'

/** Hold previews in memory until the user explicitly imports the selected server rows. */
export function FinanceTools({
  data,
  execute,
  busy,
  assets,
}: {
  data: ExpenseSnapshot
  execute: (command: ExpenseCommand) => Promise<boolean>
  busy: boolean
  assets: boolean
}) {
  const te = useDomainTranslator(en, zh)
  const { t, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const [source, setSource] = useState<BillSource>('alipay')
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [show, setShow] = useState(false)
  const [preview, setPreview] = useState<BillPreview | null>(null)
  const [choices, setChoices] = useState<ReturnType<typeof reviewChoices>>({ selected: [], overrides: {} })
  const [rules, setRules] = useState<BillRules | null>(null)
  const [fund, setFund] = useState<{ row?: Fund; details: FundDetails; currency: string; opening: string } | null>(null)
  function close() {
    setFile(null)
    setShow(false)
    setPreview(null)
    setChoices({ selected: [], overrides: {} })
  }
  async function read() {
    if (!file || !runtime || loading) return
    if (!file.size || file.size > data.limits.maxImportFileBytes) {
      pushToast(te('importSize'), 'danger')
      return
    }
    setLoading(true)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let body = ''
      for (let i = 0; i < bytes.length; i += 8192) body += String.fromCharCode(...bytes.subarray(i, i + 8192))
      const result = await runtime.ctx.remote.trueNorthExpense.previewBill({
        source,
        fileName: file.name,
        data: btoa(body),
      })
      if (!result.ok) throw new Error(result.error.message)
      setChoices(reviewChoices(undefined, result.value))
      setPreview(result.value)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : te('importContent'), 'danger')
    } finally {
      setLoading(false)
    }
  }
  if (assets)
    return (
      <>
        <div className="tnm-row-wrap">
          <Button
            size="sm"
            onClick={() =>
              setFund({
                details: {
                  name: '',
                  kind: 'cash',
                  note: '',
                  institution: '',
                  method: '',
                  maturity: '',
                  position: data.assets?.funds.length ?? 0,
                },
                currency: 'CNY',
                opening: '0',
              })
            }
          >
            {te('openFund')}
          </Button>
          <select
            className="tnm-input"
            value=""
            onChange={(e) => {
              const row = data.assets?.funds.find(f => f.id === e.target.value)
              if (row) {
                const { name, institution, kind, note, maturity, method, position } = row
                setFund({
                  row,
                  details: { name, institution, kind, note, maturity, method, position },
                  currency: row.currency,
                  opening: String(row.opening),
                })
              }
            }}
          >
            <option value="">{te('editFund')}</option>
            {data.assets?.funds.map(row => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </div>
        <BottomSheet open={!!fund} title={te(fund?.row ? 'editFund' : 'openFund')} onClose={() => setFund(null)}>
          {fund && (
            <div className="tnm-stack">
              <label>
                {te('name')}
                <input
                  className="tnm-input"
                  value={fund.details.name}
                  onChange={e => setFund({ ...fund, details: { ...fund.details, name: e.target.value } })}
                />
              </label>
              {!fund.row && (
                <>
                  <SegmentedControl
                    options={(['cash', 'bank', 'wallet'] as const).map(value => ({ value, label: te(value) }))}
                    value={fund.details.kind}
                    onChange={kind => setFund({ ...fund, details: { ...fund.details, kind } })}
                  />
                  <label>
                    {t('expenseCurrency')}
                    <input
                      className="tnm-input"
                      value={fund.currency}
                      onChange={e => setFund({ ...fund, currency: e.target.value.toUpperCase() })}
                    />
                  </label>
                  <label>
                    {te('opening')}
                    <input
                      className="tnm-input"
                      type="number"
                      value={fund.opening}
                      onChange={e => setFund({ ...fund, opening: e.target.value })}
                    />
                  </label>
                </>
              )}
              <Button
                disabled={busy || !fund.details.name.trim() || !fund.opening}
                onClick={() => {
                  const { row, details, currency, opening } = fund
                  void execute(
                    row
                      ? { kind: 'editFund', id: row.id, revision: row.revision, details, archived: row.archived }
                      : {
                        kind: 'openFund',
                        details,
                        currency,
                        opening: Number(opening),
                        since: new Date().toISOString(),
                      },
                  ).then((ok) => {
                    if (ok) setFund(null)
                  })
                }}
              >
                {t('save')}
              </Button>
            </div>
          )}
        </BottomSheet>
      </>
    )
  return (
    <>
      <div className="tnm-row-wrap">
        <Button size="sm" onClick={() => setShow(true)}>
          {te('importBills')}
        </Button>
        {data.rules && (
          <Button size="sm" onClick={() => setRules(data.rules ?? null)}>
            {te('rules')}
          </Button>
        )}
      </div>
      <BottomSheet open={!!rules} title={te('rules')} onClose={() => setRules(null)}>
        {rules && (
          <div className="tnm-stack">
            {Array.from(new Map([...rules.defaults, ...rules.edits].map(row => [row.id, row])).values()).map(
              row => (
                <label key={row.id}>
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={e =>
                      setRules({
                        ...rules,
                        edits: [
                          ...rules.edits.filter(rule => rule.id !== row.id),
                          { ...row, enabled: e.target.checked },
                        ],
                      })
                    }
                  />
                  {row.name}
                </label>
              ),
            )}
            <Button
              disabled={busy}
              onClick={() => {
                const { edits, currency, common, aliases, revision } = rules
                void execute({
                  kind: 'saveRules',
                  expectedRevision: revision,
                  input: { edits, currency, common, aliases },
                }).then((ok) => {
                  if (ok) setRules(null)
                })
              }}
            >
              {t('save')}
            </Button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet
        open={show}
        title={te('importBills')}
        onClose={() => {
          if (!busy && !loading) close()
        }}
      >
        <div className="tnm-stack">
          {!preview ? (
            <>
              <span className="tnm-meta">{te('fileHelp')}</span>
              <SegmentedControl
                value={source}
                options={(['alipay', 'wechat'] as const).map(value => ({ value, label: te(value) }))}
                onChange={(value) => {
                  if (!loading) setSource(value)
                }}
              />
              <label>
                {te('chooseFile')}
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  disabled={loading}
                  className="tnm-input"
                  onChange={e => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <Button
                disabled={!file || loading}
                onClick={() => {
                  void read()
                }}
              >
                {te('previewBill')}
              </Button>
            </>
          ) : (
            <>
              {preview.rows.map(row => (
                <label key={row.rowId} className="tnm-card">
                  <input
                    type="checkbox"
                    disabled={busy || row.state !== 'ready' || row.ignored}
                    checked={choices.selected.includes(row.rowId)}
                    onChange={e =>
                      setChoices({
                        ...choices,
                        selected: e.target.checked
                          ? [...choices.selected, row.rowId]
                          : choices.selected.filter(id => id !== row.rowId),
                      })
                    }
                  />
                  {row.counterparty} · {row.transaction.currency} {row.transaction.amount} · {te(row.state)}
                  <div className="tnm-meta">
                    {row.transaction.transactionDateTime} · {row.transaction.category}
                  </div>
                </label>
              ))}
              <Button
                disabled={busy || !choices.selected.length}
                onClick={() => {
                  void execute({
                    kind: 'importBill',
                    input: {
                      previewId: preview.previewId,
                      selectedRowIds: choices.selected,
                      overrides: choices.overrides,
                    },
                  }).then((ok) => {
                    if (ok) close()
                  })
                }}
              >
                {te('importSelected')} · {choices.selected.length}
              </Button>
            </>
          )}
          <Button disabled={busy || loading} variant="secondary" onClick={close}>
            {t('cancel')}
          </Button>
        </div>
      </BottomSheet>
    </>
  )
}
