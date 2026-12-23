/** LAN setup, per-feature routing and independent calendar revocation. */
import { useState, useEffect, useCallback, type ReactNode } from 'react'
import {
  Button,
  IconAlarmClockOutlineMedium,
  IconCheckOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconRefreshOutlineRegular,
  InlineNotice,
  ListSkeleton,
  Switch,
  Tag,
  type ButtonTone,
  type ButtonVariant,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PhoneStatus } from '@deepseek-ai/dsh-true-north-notifications/types'
import {
  CopyableField,
  SettingsActionButton,
  formatPairingCode,
  formatSettingsTimestamp,
} from './SettingsWidgets.tsx'
import css from './PhoneSettings.module.css'

/** Desktop-only management operations. */
export interface PhoneActions {
  request: (action: string) => Promise<PhoneStatus | null>
}

type PhoneActionKey =
  | 'enable'
  | 'export'
  | 'stop'
  | 'pair'
  | 'status'
  | 'confirm'
  | 'unlink'
  | 'calendar'
  | 'revoke'
  | 'test'

const ROUTING_KEYS = ['task', 'todo', 'habit', 'expense', 'automation', 'workflow', 'other'] as const

/**
 * Render the settings navigation icon for Calendar and notifications.
 * @param props - Slot-supplied icon dimensions.
 * @returns Alarm-clock glyph matching settings rail stroke weight.
 */
export function PhoneSectionIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <IconAlarmClockOutlineMedium size={size} />
}

/**
 * Render local device management for Apple Calendar subscription and iPhone push delivery.
 * @param props - Translations and host actions.
 * @returns Settings and current enrollment state.
 */
export function PhoneSettings({ request, t }: PropsLocale<'trueNorthNotifications'> & InjectFace<PhoneActions>) {
  const [state, set] = useState<PhoneStatus | null>(null)
  const [busy, lock] = useState(true)
  const [problem, fail] = useState(false)
  const [feedback, notice] = useState<'sent' | 'copied' | null>(null)

  const run = useCallback(
    async (action: string) => {
      lock(true)
      fail(false)
      notice(null)
      try {
        const data = await request(action)
        if (!data) fail(true)
        else {
          set(data)
          if (action === 'test') notice('sent')
        }
      } catch (_error) {
        fail(true)
      } finally {
        lock(false)
      }
    },
    [request],
  )

  useEffect(() => {
    void run('status')
  }, [run])

  const action = (
    key: PhoneActionKey,
    options: { variant?: ButtonVariant; tone?: ButtonTone; icon?: ReactNode } = {},
  ) => (
    <SettingsActionButton
      label={t(key)}
      disabled={busy}
      onClick={() => { void run(key) }}
      variant={options.variant}
      tone={options.tone}
      icon={options.icon}
    />
  )

  if (!state && busy) {
    return (
      <div className={css.page}>
        <ListSkeleton label={t('loading')} />
      </div>
    )
  }

  return (
    <div className={css.page}>
      <section className={css.card} aria-labelledby="tn-phone-local-heading">
        <div className={css.cardHeader}>
          <div className={css.headingGroup}>
            <div className={css.titleRow}>
              <h2 className={css.title} id="tn-phone-local-heading">{t('local')}</h2>
              <Tag tone={state?.enabled ? 'success' : 'neutral'}>
                {t(state?.enabled ? 'enabled' : 'disabled')}
              </Tag>
            </div>
            <p className={css.description}>{t('trust')}</p>
          </div>
          <div className={css.headerActions}>
            {action('status', { icon: <IconRefreshOutlineRegular size={14} /> })}
            {state?.enabled
              ? action('stop', { tone: 'danger' })
              : action('enable', { variant: 'primary' })}
          </div>
        </div>

        {problem && <InlineNotice tone="danger">{t('phoneError')}</InlineNotice>}

        {state?.enabled && (
          <>
            <div className={css.metaGrid}>
              <CopyableField
                label={t('localAddress')}
                value={state.address}
                copyLabel={t('copyValue')}
                copiedLabel={t('copiedValue')}
              />
              <div className={css.codeField}>
                <span className={css.fieldCaption}>{t('certExpires')}</span>
                <div className={css.codeBox}>
                  <span className={css.metaValue}>{formatSettingsTimestamp(state.expires)}</span>
                </div>
              </div>
            </div>

            <div className={css.subPanel}>
              <div className={css.subPanelHeader}>
                <h3 className={css.subTitle}>{t('caTitle')}</h3>
                {action('export', { icon: <IconDownloadOutlineRegular size={14} /> })}
              </div>
              <p className={css.description}>{t('certificate')}</p>
              <CopyableField
                label={t('certPath')}
                value={state.certificate}
                copyLabel={t('copyValue')}
                copiedLabel={t('copiedValue')}
              />
              <CopyableField
                label={t('fingerprint')}
                value={state.fingerprint}
                copyLabel={t('copyValue')}
                copiedLabel={t('copiedValue')}
              />
            </div>
          </>
        )}
      </section>

      {state?.enabled && (
        <>
          <section className={css.card} aria-labelledby="tn-phone-calendar-heading">
            <div className={css.cardHeader}>
              <div className={css.headingGroup}>
                <div className={css.titleRow}>
                  <h2 className={css.title} id="tn-phone-calendar-heading">{t('subscription')}</h2>
                  <Tag tone={state.calendar ? 'success' : 'neutral'}>
                    {t(state.calendar ? 'subscriptionReady' : 'subscriptionOff')}
                  </Tag>
                </div>
                <p className={css.description}>{t('subscriptionHelp')}</p>
              </div>
              <div className={css.headerActions}>
                {action('calendar', { variant: state.calendar ? 'outline' : 'primary' })}
                {state.calendar && action('revoke', { tone: 'danger' })}
              </div>
            </div>

            {state.calendar && (
              <div className={css.subPanel}>
                <div className={css.qrLayout}>
                  <div className={css.qrFrame}>
                    <img className={css.qrImage} alt={t('subscription')} src={state.calendarQr} />
                  </div>
                  <div className={css.qrBody}>
                    <div className={css.codeField}>
                      <span className={css.fieldCaption}>{t('subscriptionUrl')}</span>
                      <div className={css.codeBox}>
                        <code className={css.codeText}>{state.calendar}</code>
                      </div>
                    </div>
                    <div className={css.row}>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        icon={feedback === 'copied'
                          ? <IconCheckOutlineRegular size={14} />
                          : <IconCopyOutlineRegular size={14} />}
                        onClick={() => {
                          void navigator.clipboard.writeText(state.calendar).then(
                            () => { notice('copied') },
                            () => { fail(true) },
                          )
                        }}
                      >
                        {t('copy')}
                      </Button>
                    </div>
                    {feedback === 'copied' && <InlineNotice tone="success" role="status">{t('copied')}</InlineNotice>}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className={css.card} aria-labelledby="tn-phone-push-heading">
            <div className={css.cardHeader}>
              <div className={css.headingGroup}>
                <div className={css.titleRow}>
                  <h2 className={css.title} id="tn-phone-push-heading">{t('push')}</h2>
                  <Tag tone={state.pending ? 'warning' : state.paired ? 'success' : 'neutral'}>
                    {t(state.pending ? 'pairPending' : state.paired ? 'paired' : 'unpaired')}
                  </Tag>
                </div>
                <p className={css.description}>{t('guide')}</p>
              </div>
              <div className={css.headerActions}>
                {state.pending
                  ? action('confirm', { variant: 'primary' })
                  : action('pair', { variant: state.paired ? 'outline' : 'primary' })}
                {action('status', { icon: <IconRefreshOutlineRegular size={14} /> })}
                {state.paired && (
                  <>
                    {action('test')}
                    {action('unlink', { tone: 'danger' })}
                  </>
                )}
              </div>
            </div>

            {state.pending && <InlineNotice tone="warning">{t('pending')}</InlineNotice>}
            {feedback === 'sent' && <InlineNotice tone="success" role="status">{t('sent')}</InlineNotice>}
            {state.failed && <InlineNotice tone="danger">{t('pushError')}</InlineNotice>}

            {state.code && (
              <div className={css.subPanel}>
                <div className={css.qrLayout}>
                  <div className={css.qrFrame}>
                    <img className={css.qrImage} alt={t('pair')} src={state.pairQr} />
                  </div>
                  <div className={css.qrBody}>
                    <CopyableField
                      label={t('pairCode')}
                      value={state.code}
                      display={formatPairingCode(state.code)}
                      copyLabel={t('copyValue')}
                      copiedLabel={t('copiedValue')}
                      prominent
                    />
                  </div>
                </div>
              </div>
            )}

            <div className={css.dividerSection}>
              <div className={css.subHeadingGroup}>
                <h3 className={css.subTitle}>{t('routingTitle')}</h3>
                <p className={css.description}>{t('routing')}</p>
              </div>
              <div className={css.switchList}>
                {ROUTING_KEYS.map(key => (
                  <div key={key} className={css.switchRow}>
                    <span>{t(key)}</span>
                    <Switch
                      label={t(key)}
                      checked={!state.disabled.includes(key)}
                      disabled={busy}
                      onChange={on => void run((on ? 'on:' : 'off:') + key)}
                    />
                  </div>
                ))}
              </div>
              {!state.disabled.includes('todo') && state.calendar && (
                <InlineNotice tone="warning">{t('duplicate')}</InlineNotice>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
