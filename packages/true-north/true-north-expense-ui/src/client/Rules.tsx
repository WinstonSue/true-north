/** Editable statement rules and explicit, versioned changes to remembered choices. */
import { useEffect, useId, useRef, useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Checkbox, DesignSelect, Input, InlineNotice, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  BillCondition,
  BillRule,
  BillRuleId,
  BillRules,
  BillRuleSettings,
  BillPreviewRequest,
  BillRow,
  ExpenseCommandId,
  Fund,
  TransactionType,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type { ExpenseActions } from './types.ts'
import type { ExpenseLocaleKey } from './locales.ts'
import { categoryLabel } from './format.ts'
import { CategoryField, defaultCodes } from './Fields.tsx'
import css from './ExpensePage.module.css'

type Props = Pick<PropsLocale<'trueNorthExpense'>, 't'> &
  Pick<ExpenseActions, 'execute' | 'preview'> & {
    settings: BillRules
    funds: Fund[]
    options: { id: string; type: TransactionType }[]
  }
type T = Props['t']
const fields = [
  'source',
  'counterparty',
  'product',
  'originalType',
  'direction',
  'method',
  'status',
  'note',
  'currency',
  'amount',
  'detail',
  'description',
] as const
const ops = ['equals', 'contains', 'excludes', 'starts', 'ends', 'between'] as const
const actions = ['expense', 'income', 'transfer', 'assign', 'refund', 'review', 'ignore'] as const
const choices = (items: readonly ExpenseLocaleKey[], t: T) => items.map(value => ({ value, label: t(value) }))
const newCondition = (): BillCondition => ({ field: 'counterparty', op: 'contains', value: '' })
const newId = () => brandString<BillRuleId>(randomUUID())
const blank = (): BillRule => ({
  id: newId(),
  name: '',
  priority: 110,
  any: false,
  enabled: true,
  conditions: [newCondition()],
  action: 'expense',
  category: 'other_expense',
})
const fundChoices = (funds: Fund[]) =>
  funds.filter(f => !f.archived).map(f => ({ value: f.id, label: f.name + ' · ' + f.currency }))
const effective = (s: BillRules) =>
  [...new Map([...s.defaults, ...s.edits].map(r => [r.id, r])).values()].sort((a, b) => b.priority - a.priority)
const standard = (s: BillRules): BillRuleSettings => ({
  edits: s.edits,
  common: s.common,
  currency: s.currency,
  aliases: s.aliases,
})
const summarize = (rule: BillRule, t: T) =>
  rule.conditions
    .map(c => [t(c.field === 'description' ? 'ruleDescription' : c.field), t(c.op), c.value].join(' '))
    .join(rule.any ? ' / ' : ' + ')

function useSave(props: Props, done: () => void, editing = false) {
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState<ExpenseLocaleKey>()
  const [retry, retain] = useState<{ input: BillRuleSettings; revision: number; id: ExpenseCommandId }>()
  const [opened] = useState(props.settings.revision)
  const revision = editing ? opened : props.settings.revision
  async function save(input: BillRuleSettings) {
    if (busy) return
    const request = retry ?? { input, revision, id: brandString<ExpenseCommandId>(randomUUID()) }
    setBusy(true)
    fail(undefined)
    try {
      const response = await props.execute(
        { kind: 'saveRules', input: request.input, expectedRevision: request.revision },
        request.id,
      )
      if (!response.ok) {
        retain(request)
        fail('resultUnknown')
        return
      }
      retain(undefined)
      const result = response.value
      if (result.status === 'applied' || result.status === 'noop') done()
      else fail(result.status === 'conflict' ? 'conflict' : 'ruleInvalid')
    } catch (_error) {
      retain(request)
      fail('resultUnknown')
    } finally {
      setBusy(false)
    }
  }
  const t = props.t
  const notice = error ? (
    <InlineNotice tone="danger">
      {t(error)}
      {retry && (
        <Button disabled={busy} onClick={() => void save(retry.input)}>
          {t('retry')}
        </Button>
      )}
    </InlineNotice>
  ) : null
  return { save, notice, locked: busy || !!retry }
}

/** Manage factory overrides, named custom decisions and payment aliases.
 * @param props - Current ledger settings and actions.
 * @returns Rule list or the selected editor.
 */
export function Rules(props: Props) {
  const { t, settings, funds } = props
  const [query, search] = useState('')
  const [filter, choose] = useState('allRows')
  const [draft, edit] = useState<BillRule>()
  const [remove, confirm] = useState<BillRuleId>()
  const [saved, mark] = useState(false)
  const tabsId = useId()
  const [tab, select] = useState('ruleActions')
  const done = () => {
    edit(undefined)
    confirm(undefined)
    mark(true)
  }
  const { save, notice, locked } = useSave(props, done)
  const list = effective(settings)
  const shown = list.filter(
    r =>
      [r.name, summarize(r, t), t(r.action), categoryLabel(r.category ?? '', t)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (filter === 'allRows' ||
        (filter === 'ruleOff' && !r.enabled) ||
        (filter === 'ruleClassification' && r.category) ||
        (filter === 'ruleIgnore' && r.action === 'ignore') ||
        (filter === 'ruleUser' && settings.edits.some(x => x.id === r.id)) ||
        (filter === 'ruleAliases' && (r.origin || r.target || r.fromLabel || r.toLabel))),
  )
  if (draft) return <RuleEditor {...props} initial={draft} close={() =>{  edit(undefined) }} done={done} />
  return (
    <div className={css.form}>
      <div className={css.ruleTabs}>
        <SegmentedControl
          id={tabsId}
          label={t('rules')}
          disabled={locked}
          value={tab}
          options={(['ruleActions', 'ruleAliases', 'rulePrefs'] as const).map(value => ({ value, label: t(value) }))}
          onChange={(value) => {
            select(value)
            mark(false)
          }}
        />
      </div>
      <div className={css.form} role="tabpanel" id={`${tabsId}-${tab}-panel`} aria-labelledby={`${tabsId}-${tab}`}>
        {notice}
        {saved && <span className={css.help}>{t('ruleSaved')}</span>}
        {tab !== 'ruleActions' ? (
          <Preferences key={`${tab}-${settings.revision}`} {...props} aliases={tab === 'ruleAliases'} done={done} />
        ) : (
          <>
            <div className={css.ruleToolbar}>
              <Input
                className={css.ruleSearch ?? ''}
                aria-label={t('ruleFind')}
                placeholder={t('ruleFind')}
                value={query}
                onChange={(e) =>{  search(e.target.value) }}
              />
              <DesignSelect
                aria-label={t('ruleFilter')}
                value={filter}
                onChange={choose}
                options={choices(
                  ['allRows', 'ruleClassification', 'ruleAliases', 'ruleIgnore', 'ruleUser', 'ruleOff'],
                  t,
                )}
              />
              <Button variant="soft" disabled={locked} onClick={() =>{  edit(blank()) }}>
                {t('ruleNew')}
              </Button>
            </div>
            <span className={css.help}>{t('ruleHelp')}</span>
            <div>
              {!shown.length && t('ruleEmpty')}
              {shown.map((r) => {
                const built = settings.defaults.some(d => d.id === r.id)
                const changed = settings.edits.some(d => d.id === r.id)
                const others = settings.edits.filter(d => d.id !== r.id)
                const reset = () => void save({ ...standard(settings), edits: others })
                return (
                  <article key={r.id} className={css.ruleLine}>
                    <div className={css.actions}>
                      <strong>{r.name}</strong>
                      <span className={css.help}>
                        {t(!built ? 'ruleUser' : changed ? 'ruleModified' : 'ruleBuilt')} · {t('rulePriority')}{' '}
                        {r.priority}
                      </span>
                    </div>
                    <div className={css.help}>{summarize(r, t)}</div>
                    <div className={css.actions}>
                      <span className={css.ruleResult}>
                        {[
                          t(r.action),
                          r.category && categoryLabel(r.category, t),
                          funds.find(f => f.id === r.origin)?.name ??
                            r.fromLabel
                              ?.replace('@method', t('rulePayment'))
                              .replace('@wallet', t('ruleWallet'))
                              .replace('@credit', t('statementCard')),
                          funds.find(f => f.id === r.target)?.name ??
                            r.toLabel
                              ?.replace('@method', t('rulePayment'))
                              .replace('@wallet', t('ruleWallet'))
                              .replace('@credit', t('statementCard')),
                          r.tag,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <Checkbox
                        className={css.ruleToggle ?? ''}
                        label={t(r.enabled ? 'ruleEnabled' : 'ruleOff')}
                        checked={r.enabled}
                        disabled={locked}
                        onChange={enabled =>
                          void save({ ...standard(settings), edits: [...others, { ...r, enabled }] })
                        }
                      />
                      <Button size="sm" variant="outline" disabled={locked} onClick={() =>{  edit(r) }}>
                        {t('edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked}
                        onClick={() =>{
                          edit({ ...r, id: newId(), name: r.name + ' · ' + t('ruleCopy'), priority: r.priority + 1 }) }
                        }
                      >
                        {t('ruleCopy')}
                      </Button>
                      {built && changed && (
                        <Button size="sm" variant="outline" disabled={locked} onClick={reset}>
                          {t('ruleRestore')}
                        </Button>
                      )}
                      {!built && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={locked}
                          onClick={() =>{ if (remove === r.id) reset(); else confirm(r.id) }}
                        >
                          {t(remove === r.id ? 'ruleConfirm' : 'remove')}
                        </Button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Preferences(props: Props & { aliases: boolean; done: () => void }) {
  const { settings, t, funds } = props
  const [data, set] = useState(() => standard(settings))
  const [codes, change] = useState(data.common.join(', '))
  const { notice, save, locked } = useSave(props, props.done, true)
  const active = funds.filter(f => !f.archived)
  const first = active[0]
  const valid = (code: string) => /^[A-Z]{3}$/.test(code)
  const common = [...new Set(codes.split(/[,，\s]+/).filter(Boolean))]
  return (
    <div className={`${css.form} ${css.preferences}`}>
      {props.aliases ? (
        <>
          {data.aliases.map((a, i) => (
            <div className={css.actions} key={i}>
              <label>
                {t('ruleAlias')}
                <Input
                  disabled={locked}
                  value={a.label}
                  onChange={(e) =>{
                    set({
                      ...data,
                      aliases: data.aliases.map((b, j) => (i === j ? { ...a, label: e.target.value } : b)),
                    }) }
                  }
                />
              </label>
              <label>
                {t('fund')}
                <DesignSelect
                  disabled={locked}
                  options={fundChoices(funds)}
                  value={a.fund}
                  onChange={(id) => {
                    const f = active.find(x => x.id === id)
                    if (f)
                      set({
                        ...data,
                        aliases: data.aliases.map((b, j) => (i === j ? { ...a, fund: f.id, currency: f.currency } : b)),
                      })
                  }}
                />
              </label>
              <Button
                variant="outline"
                disabled={locked}
                onClick={() =>{  set({ ...data, aliases: data.aliases.filter((_, j) => j !== i) }) }}
              >
                {t('remove')}
              </Button>
            </div>
          ))}
          {!first && t('fundHelp')}
        </>
      ) : (
        <>
          <label>
            {t('ruleDefault')}
            <Input
              disabled={locked}
              maxLength={3}
              value={data.currency}
              onChange={(e) =>{  set({ ...data, currency: e.target.value.toUpperCase() }) }}
            />
          </label>
          <label>
            {t('ruleCommon')}
            <Input disabled={locked} value={codes} onChange={(e) =>{  change(e.target.value.toUpperCase()) }} />
          </label>
        </>
      )}
      {notice}
      <div className={css.formActions}>
        {props.aliases ? (
          <Button
            variant="outline"
            className={`${css.neutralAction} ${css.addAlias}`}
            disabled={locked || !first}
            onClick={() => {
              if (first) set({ ...data, aliases: [...data.aliases, { label: '', fund: first.id, currency: first.currency }] })
            }}
          >
            {t('ruleAddAlias')}
          </Button>
        ) : (
          <Button
            variant="outline"
            className={css.neutralAction}
            disabled={locked}
            onClick={() => {
              set({ ...data, currency: 'CNY' })
              change(defaultCodes.join(', '))
            }}
          >
            {t('ruleRestore')}
          </Button>
        )}
        <Button
          variant="primary"
          disabled={locked || !valid(data.currency) || !common.every(valid) || data.aliases.some(a => !a.label.trim())}
          onClick={() => void save({ ...data, common: [...new Set([data.currency, ...common])] })}
        >
          {t('save')}
        </Button>
      </div>
    </div>
  )
}

/** Suggest only stable provider facts, leaving the rule editable until confirmation.
 * @param row - Statement line and its reviewed choices.
 * @param source - Provider selected for this import.
 * @param funds - Accounts already present in the ledger.
 * @returns An unsaved, editable decision.
 */
export function suggestedRule(row: BillRow, source: string, funds: Fund[]): BillRule {
  const literal = (v: string) =>
    v
      .replace(/\d{4}[-./年]\d{1,2}[-./月]\d{1,2}日?|\d{5,}|[|]/g, ' ')
      .split(/\s+|[-·]/)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)[0] ?? ''
  const personal = row.matched?.some(id => id === 'default.external')
  const merchant = personal ? row.counterparty : literal(row.counterparty)
  const product = personal ? row.product : row.product?.includes('充值') ? '充值' : literal(row.product ?? '')
  const result = blank()
  result.name = [merchant, product].filter(Boolean).join(' · ')
  result.conditions = [{ field: 'source', op: 'equals', value: source }]
  if (merchant) result.conditions.push({ field: 'counterparty', op: personal ? 'equals' : 'contains', value: merchant })
  if (product) result.conditions.push({ field: 'product', op: personal ? 'equals' : 'contains', value: product })
  if (personal && row.direction) result.conditions.push({ field: 'direction', op: 'equals', value: row.direction })
  if (result.conditions.length === 1) result.conditions.push(newCondition())
  if (row.method && (personal || (row.accountId && funds.some(f => f.id === row.accountId))))
    result.conditions.push({ field: 'method', op: 'equals', value: row.method })
  if (row.accountId && funds.some(f => f.id === row.accountId)) result.origin = row.accountId
  if (row.destination) {
    result.action = 'transfer'
    delete result.category
    if (funds.some(f => f.id === row.destination)) result.target = row.destination
    else if (row.destinationLabel) result.toLabel = row.destinationLabel
  } else {
    result.action = row.transaction.type
    result.category = row.transaction.category
  }
  return result
}

/** Shared editor for the standalone list and in-preview corrections.
 * @param props - Draft, preview sample and write actions.
 * @returns Editable rule with a read-only test run.
 */
export function RuleEditor(
  props: Props & {
    initial: BillRule
    close: () => void
    done: () => void
    sample?: () => Promise<BillPreviewRequest>
    once?: (rule: BillRule) => void
  },
) {
  const { settings, t, funds, options, initial, close, done, sample, once } = props
  const [draft, set] = useState(initial)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' })
  }, [])
  const [trial, result] = useState<BillRow[]>()
  const [pending, wait] = useState(false)
  const [failed, fail] = useState(false)
  const { save, notice, locked } = useSave(props, done, true)
  const disabled = locked || pending
  function update(next: BillRule) {
    set(next)
    result(undefined)
    fail(false)
  }
  const patch = (change: Partial<BillRule>) =>{  update({ ...draft, ...change }) }
  const valid =
    draft.name.trim() &&
    Number.isSafeInteger(draft.priority) &&
    draft.conditions.every(c => c.value.trim()) &&
    (draft.action !== 'transfer' || draft.target || draft.toLabel)
  const existing = effective(settings).filter(
    r =>
      r.id !== draft.id &&
      r.conditions.some(
        c => c.field !== 'source' && draft.conditions.some(d => c.field === d.field && c.value === d.value),
      ),
  )
  async function run() {
    wait(true)
    fail(false)
    try {
      const requests: BillPreviewRequest[] = sample
        ? [await sample()]
        : [
          { source: 'alipay', history: 'scan', fileName: '', data: '' },
          { source: 'wechat', history: 'scan', fileName: '', data: '' },
        ]
      const rows: BillRow[] = []
      for (const request of requests) {
        const response = await props.preview({ ...request, trial: draft, rule: draft.id })
        if (!response.ok) {
          fail(true)
          return
        }
        rows.push(...response.value.rows)
      }
      result(rows)
    } catch (_error) {
      fail(true)
    } finally {
      wait(false)
    }
  }
  function endpoint(target: boolean) {
    const field = target ? 'target' : 'origin',
      labelKey = target ? 'toLabel' : 'fromLabel'
    return (
      <label>
        {t(target ? 'destination' : 'fund')}
        <DesignSelect
          disabled={disabled}
          value={draft[field] ?? draft[labelKey] ?? ''}
          options={[
            { value: '', label: t('ruleAuto') },
            { value: '@method', label: t('rulePayment') },
            { value: '@wallet', label: t('ruleWallet') },
            ...(target ? [{ value: '@credit', label: t('statementCard') }] : []),
            ...['蚂蚁财富', '花呗', '余额宝', '零钱通', '微信零钱', '支付宝余额'].map(value => ({
              value,
              label: value,
            })),
            ...fundChoices(funds),
          ]}
          onChange={(value) => {
            const next = { ...draft }
            if (target) {
              delete next.target
              delete next.toLabel
            } else {
              delete next.origin
              delete next.fromLabel
            }
            const f = funds.find(x => x.id === value)
            if (f) next[field] = f.id
            else if (value) next[labelKey] = value
            update(next)
          }}
        />
      </label>
    )
  }
  const editable =
    draft.action === 'income' || draft.action === 'expense' || draft.action === 'assign' || draft.action === 'transfer'
  return (
    <div className={css.form} ref={top}>
      <div className={css.actions}>
        <strong className={css.ruleResult}>
          {t(
            settings.defaults.some(r => r.id === draft.id) || settings.edits.some(r => r.id === draft.id)
              ? 'ruleUpdate'
              : 'ruleNew',
          )}
        </strong>
        <Button variant="outline" disabled={disabled} onClick={close}>
          {t('cancel')}
        </Button>
      </div>
      <fieldset disabled={disabled}>
        <div className={css.pair}>
          <label>
            {t('ruleName')}
            <Input value={draft.name} onChange={(e) =>{  patch({ name: e.target.value }) }} />
          </label>
          <label>
            {t('rulePriority')}
            <Input
              type="number"
              value={String(draft.priority)}
              onChange={(e) =>{  patch({ priority: Number(e.target.value) }) }}
            />
          </label>
        </div>
        <Checkbox
          className={css.ruleToggle ?? ''}
          label={t('ruleEnabled')}
          checked={draft.enabled}
          disabled={disabled}
          onChange={(enabled) =>{  patch({ enabled }) }}
        />
        <label>
          {t('ruleMatch')}
          <DesignSelect
            disabled={disabled}
            value={draft.any ? 'ruleAny' : 'ruleAll'}
            options={choices(['ruleAll', 'ruleAny'], t)}
            onChange={(v) =>{  patch({ any: v === 'ruleAny' }) }}
          />
        </label>
        {draft.conditions.map((c, index) => {
          const change = (values: Partial<BillCondition>) =>{
            patch({ conditions: draft.conditions.map((item, i) => (i === index ? { ...item, ...values } : item)) }) }
          return (
            <div className={css.ruleCondition} key={index}>
              <DesignSelect
                aria-label={t('ruleField')}
                disabled={disabled}
                value={c.field}
                options={fields.map(value => ({
                  value,
                  label: t(value === 'description' ? 'ruleDescription' : value),
                }))}
                onChange={(field) =>{
                  change({
                    field: fields.find(x => x === field) ?? c.field,
                    op: field === 'amount' ? 'between' : field === 'source' ? 'equals' : 'contains',
                    value: field === 'source' ? 'alipay' : '',
                  }) }
                }
              />
              <DesignSelect
                aria-label={t('ruleOperator')}
                disabled={disabled}
                value={c.op}
                options={choices(
                  ops.filter(o =>
                    c.field === 'source'
                      ? o === 'equals' || o === 'excludes'
                      : c.field === 'amount'
                        ? o === 'between' || o === 'equals'
                        : o !== 'between',
                  ),
                  t,
                )}
                onChange={(op) =>{  change({ op: ops.find(x => x === op) ?? c.op }) }}
              />
              {c.field === 'source' ? (
                <DesignSelect
                  aria-label={t('ruleValue')}
                  disabled={disabled}
                  value={c.value}
                  options={choices(['alipay', 'wechat'], t)}
                  onChange={(value) =>{  change({ value }) }}
                />
              ) : (
                <Input
                  aria-label={t('ruleValue')}
                  value={c.value}
                  onChange={(e) =>{  change({ value: e.target.value }) }}
                />
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={disabled || draft.conditions.length === 1}
                onClick={() =>{  patch({ conditions: draft.conditions.filter((_, i) => i !== index) }) }}
              >
                {t('remove')}
              </Button>
            </div>
          )
        })}
        <div className={css.actions}>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() =>{  patch({ conditions: [...draft.conditions, newCondition()] }) }}
          >
            {t('ruleAdd')}
          </Button>
          <span className={css.help}>{t('ruleExplain')}</span>
        </div>
        <label>
          {t('ruleAction')}
          <DesignSelect
            disabled={disabled}
            value={draft.action}
            options={choices(actions, t)}
            onChange={(value) => {
              const next = { ...draft, action: actions.find(a => a === value) ?? draft.action }
              delete next.category
              delete next.toLabel
              delete next.target
              delete next.transferIfOwned
              delete next.refundMarker
              delete next.refundMerchants
              delete next.skipClosedRefunds
              delete next.acceptedStatus
              if (['ignore', 'review', 'refund'].includes(value)) {
                delete next.origin
                delete next.fromLabel
                delete next.tag
              }
              update(next)
            }}
          />
        </label>
        {draft.action === 'income' && (
          <label>
            {t('ownedIncome')}
            <Input
              value={draft.transferIfOwned ?? ''}
              onChange={(e) => {
                const next = { ...draft }
                if (e.target.value) next.transferIfOwned = e.target.value
                else delete next.transferIfOwned
                update(next)
              }}
            />
            <span className={css.help}>{t('ownedHelp')}</span>
          </label>
        )}
        {draft.action === 'refund' && (
          <label>
            {t('refundMarker')}
            <Input
              value={draft.refundMarker ?? ''}
              onChange={(e) => {
                const next = { ...draft }
                if (e.target.value) next.refundMarker = e.target.value
                else delete next.refundMarker
                update(next)
              }}
            />
            <span className={css.help}>{t('markerHelp')}</span>
          </label>
        )}
        {draft.action === 'refund' && (
          <label>
            {t('refundMerchants')}
            <Input
              value={draft.refundMerchants ?? ''}
              onChange={(e) => {
                const next = { ...draft }
                if (e.target.value) next.refundMerchants = e.target.value
                else delete next.refundMerchants
                update(next)
              }}
            />
            <span className={css.help}>{t('refundMerchantsHelp')}</span>
          </label>
        )}
        {draft.action === 'refund' && (
          <Checkbox
            className={css.ruleToggle ?? ''}
            label={t('skipClosedRefunds')}
            checked={!!draft.skipClosedRefunds}
            disabled={disabled}
            onChange={(skipClosedRefunds) =>{  patch({ skipClosedRefunds }) }}
          />
        )}
        {draft.action !== 'assign' && draft.action !== 'review' && draft.action !== 'ignore' && (
          <label>
            {t('settledStatuses')}
            <Input
              value={draft.acceptedStatus ?? ''}
              onChange={(e) => {
                const next = { ...draft }
                if (e.target.value) next.acceptedStatus = e.target.value
                else delete next.acceptedStatus
                update(next)
              }}
            />
            <span className={css.help}>{t('settledHelp')}</span>
          </label>
        )}
        {editable && (
          <>
            <div className={css.pair}>
              {endpoint(false)}
              {draft.action === 'transfer' ? (
                endpoint(true)
              ) : (
                <CategoryField
                  disabled={disabled}
                  t={t}
                  value={draft.category ?? ''}
                  options={options.filter(o => draft.action === 'assign' || o.type === draft.action)}
                  onChange={(value) => {
                    const next = { ...draft }
                    if (value) next.category = value
                    else delete next.category
                    update(next)
                  }}
                />
              )}
            </div>
            <label>
              {t('tags')}
              <Input
                value={draft.tag ?? ''}
                onChange={(e) => {
                  const next = { ...draft }
                  if (e.target.value) next.tag = e.target.value
                  else delete next.tag
                  update(next)
                }}
              />
            </label>
          </>
        )}
      </fieldset>
      {!!existing.length && (
        <details>
          <summary>
            {t('ruleSimilar')} · {existing.length}
          </summary>
          {existing.map(r => (
            <div key={r.id} className={css.assetLine}>
              <span>
                {r.name} · {summarize(r, t)}
              </span>
              <Button
                variant="outline"
                disabled={disabled}
                onClick={() =>{  update({ ...draft, id: r.id, name: r.name }) }}
              >
                {t('ruleUpdate')}
              </Button>
            </div>
          ))}
        </details>
      )}
      <span className={css.help}>{t(sample ? 'ruleApplyHelp' : 'ruleTestHelp')}</span>
      {failed && <InlineNotice tone="danger">{t('ruleInvalid')}</InlineNotice>}
      {notice}
      {trial && (
        <div>
          <strong>
            {t(sample ? 'ruleCurrent' : 'ruleHits')} · {trial.length}
          </strong>
          {trial.slice(0, 10).map(r => (
            <div key={r.importKey + r.rowId} className={css.assetLine}>
              <span>{r.transaction.description}</span>
              <span>
                {r.reason
                  ? t(r.reason)
                  : r.internal
                    ? t('transfer')
                    : t(r.transaction.type) + ' · ' + categoryLabel(r.transaction.category, t)}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className={css.actions}>
        <Button variant="outline" disabled={disabled || !valid || !draft.enabled} onClick={() => void run()}>
          {t('ruleTry')}
        </Button>
        {once && trial && (
          <Button variant="outline" disabled={disabled || !trial.length} onClick={() =>{  once(draft) }}>
            {t('ruleBatch')}
          </Button>
        )}
        <Button
          variant="primary"
          disabled={disabled || !valid}
          onClick={() =>
            void save({ ...standard(settings), edits: [...settings.edits.filter(r => r.id !== draft.id), draft] })
          }
        >
          {t('save')}
        </Button>
      </div>
    </div>
  )
}
