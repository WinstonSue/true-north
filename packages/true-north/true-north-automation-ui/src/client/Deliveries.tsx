/** Operation-scoped delivery history keeps unknown outcomes separate from evidence-backed human decisions. */
import { useEffect, useState } from 'react'
import {
  Button,
  DesignSelect,
  EmptyState,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  Pill,
  Tag,
  Textarea,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { DeliveryRecord } from '@deepseek-ai/dsh-true-north-notification-delivery/types'
import type { AutomationActions } from './types.ts'
import css from './Automation.module.css'

type Props = Pick<PropsRuntime<'trueNorth.automation.deliveries'>,
  'operationId' | 'disabled' | 'busy' | 'uncertain' | 'notice' | 'useResource'> & PropsLocale<'trueNorthAutomation'> &
  InjectFace<Pick<AutomationActions, 'send' | 'retry'>>

function deliveryTone(status: DeliveryRecord['status']): TagTone {
  switch (status) {
    case 'sent': return 'success'
    case 'pending':
    case 'sending': return 'info'
    case 'retry':
    case 'unknown': return 'warning'
    case 'failed':
    case 'blocked': return 'danger'
  }
}

/**
 * Read current operation deliveries and bind manual evidence to the displayed attempt.
 * @param props - Exact operation, shared admission status and durable delivery actions.
 * @returns bounded history, unresolved-outcome filtering and evidence-based recovery.
 */
export function DeliveryList(props: Props) {
  const { operationId, disabled, busy, uncertain, notice, send, retry, t } = props
  const [before, setBefore] = useState<string | null>(null), [filter, setFilter] = useState<'all' | 'unknown'>('all')
  const [reviewed, setReviewed] = useState<DeliveryRecord | null>(null)
  const [decision, setDecision] = useState({ outcome: '' as 'sent' | 'not-sent' | '', evidence: '', messageId: '' })
  useEffect(() => { setBefore(null); setFilter('all'); setReviewed(null) }, [operationId])
  const parameters = new URLSearchParams({ operationId, filter, ...(before ? { before } : {}) })
  const resource = props.useResource<'true-north-automation-deliveries'>(`dsh-resource://true-north-automation-deliveries/operation?${parameters}`)
  const page = resource.value, current = page?.items.find(row => row.id === reviewed?.id)
  const stale = !!reviewed && (!current || current.status !== 'unknown' || current.attempt !== reviewed.attempt || current.updatedAt !== reviewed.updatedAt)
  const choose = (row: DeliveryRecord): void => { setReviewed(structuredClone(row)); setDecision({ outcome: '', evidence: '', messageId: row.messageId ?? '' }) }
  const retryOriginal = (): void => { void retry().then((saved) => { if (saved) setReviewed(null) }) }
  return (
    <section className={css.card} aria-label={t('deliveries')}>
      <div className={css.cardHeader}>
        <h3>{t('deliveries')}</h3>
        <div className={css.actions}>
          <Pill active={filter === 'all'} onClick={() => { setFilter('all'); setBefore(null) }}>{t('allDeliveries')}</Pill>
          <Pill active={filter === 'unknown'} onClick={() => { setFilter('unknown'); setBefore(null) }}>{t('unknownDeliveries', { count: page?.unknownCount ?? 0 })}</Pill>
        </div>
      </div>
      {resource.failure && <InlineNotice tone="danger">{t('deliveryLoadFailed')}</InlineNotice>}
      {!page && !resource.failure && <ListSkeleton label={t('loading')} rows={2} />}
      {page && !page.items.length && <EmptyState compact title={t('noDeliveries')} />}
      {page && page.items.length > 0 && (
        <div className={css.list}>
          {page.items.map(row => (
            <article key={row.id} className={css.row}>
              <div className={css.rowBody}>
                <div className={css.rowTitleLine}>
                  <h4>{row.input.title}</h4>
                  <Tag tone={deliveryTone(row.status)}>{t(`delivery.${row.status}`)}</Tag>
                </div>
                <div className={css.metadata}>
                  <span>{row.input.channelId}</span>
                  <span>· {t('deliveryAttempt', { attempt: row.attempt })}</span>
                  <span>· {new Date(row.updatedAt).toLocaleString()}</span>
                </div>
                {row.status === 'unknown' && <p className={css.help}>{t('deliveryUnknownHelp')}</p>}
                {['failed', 'blocked'].includes(row.status) && <p className={css.help}>{t('deliveryFailureHelp')}</p>}
                {row.reason && (
                  <details className={css.disclosure}>
                    <summary>{t('deliveryDetails')}</summary>
                    <p className={css.help}>{row.reason}</p>
                  </details>
                )}
                {row.messageId && <p className={css.technical}>{row.messageId}</p>}
              </div>
              <div className={css.actions}>
                {['failed', 'retry', 'blocked'].includes(row.status) && (
                  <Button size="sm" variant="outline" disabled={disabled} onClick={() => { void send({ kind: 'retryDelivery', id: row.id }) }}>{t('retryDelivery')}</Button>
                )}
                {row.status === 'unknown' && (
                  <Button size="sm" variant="outline" disabled={disabled} onClick={() => { choose(row) }}>{t('reviewDelivery')}</Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {(before || page?.nextCursor) && (
        <div className={css.actions}>
          {before && <Button size="sm" variant="outline" onClick={() => { setBefore(null) }}>{t('latestDeliveries')}</Button>}
          {page?.nextCursor && <Button size="sm" variant="outline" onClick={() => { setBefore(page.nextCursor) }}>{t('moreDeliveries')}</Button>}
        </div>
      )}
      {reviewed && (
        <Modal open title={t('reviewDelivery')} closeLabel={t('close')} onClose={() => { if (!disabled) setReviewed(null) }} className={css.formDialog ?? ''} contentClassName={css.formDialogContent ?? ''}>
          <form className={css.form} onSubmit={(event) => {
            event.preventDefault()
            if (disabled || stale || !decision.outcome) return
            void send({
              kind: 'reconcileDelivery',
              request: {
                id: reviewed.id,
                expectedAttempt: reviewed.attempt,
                expectedUpdatedAt: reviewed.updatedAt,
                outcome: decision.outcome,
                evidence: decision.evidence,
                messageId: decision.messageId.trim() || null,
              },
            }).then((saved) => { if (saved) setReviewed(null) })
          }}>
            <p className={css.bodyText}>{reviewed.input.title} · {reviewed.input.channelId} · {t('deliveryAttempt', { attempt: reviewed.attempt })}</p>
            <p className={css.help}>{t('deliveryEvidenceHelp')}</p>
            {notice && <InlineNotice tone={uncertain ? 'warning' : 'danger'}>{t(notice)}</InlineNotice>}
            {stale && <InlineNotice tone="warning">{t('deliveryChanged')}</InlineNotice>}
            <fieldset disabled={disabled || stale}>
              <label>
                {t('deliveryOutcome')}
                <DesignSelect
                  aria-label={t('deliveryOutcome')}
                  disabled={disabled || stale}
                  value={decision.outcome}
                  options={[
                    { value: '', label: t('chooseDeliveryOutcome') },
                    { value: 'not-sent', label: t('deliveryNotSent') },
                    { value: 'sent', label: t('deliverySent') },
                  ]}
                  onChange={(next) => {
                    setDecision({
                      ...decision,
                      outcome: next === 'sent' ? 'sent' : next === 'not-sent' ? 'not-sent' : '',
                    })
                  }}
                />
              </label>
              <label>{t('deliveryEvidence')}<Textarea required value={decision.evidence} onChange={(event) => { setDecision({ ...decision, evidence: event.target.value }) }} /></label>
              <label>{t('deliveryMessageId')}<Input value={decision.messageId} onChange={(event) => { setDecision({ ...decision, messageId: event.target.value }) }} /></label>
            </fieldset>
            <div className={css.formActions}>
              {stale && <Button variant="outline" disabled={disabled} onClick={() => { if (current?.status === 'unknown') choose(current); else setReviewed(null) }}>{t('reloadDelivery')}</Button>}
              {uncertain && <Button variant="outline" disabled={busy} onClick={retryOriginal}>{t('retry')}</Button>}
              <Button type="submit" variant="primary" disabled={disabled || stale || !decision.outcome || !decision.evidence.trim()}>{t('saveDeliveryEvidence')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  )
}
