/** LAN setup, per-feature routing and independent calendar revocation. */
import { useState, useEffect, useCallback } from 'react'
import { Button, Switch, ListSkeleton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PhoneStatus } from '@deepseek-ai/dsh-true-north-notifications/types'
import css from './PhoneSettings.module.css'

/** Desktop-only management operations. */
export interface PhoneActions {
  request: (action: string) => Promise<PhoneStatus | null>
}

/** Render local device management.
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
    key: 'enable' | 'export' | 'stop' | 'pair' | 'status' | 'confirm' | 'unlink' | 'calendar' | 'revoke' | 'test',
  ) => (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(key)}>
      {t(key)}
    </Button>
  )
  if (!state && busy) return <ListSkeleton label={t('loading')} />
  return (
    <div className={css.page}>
      <section>
        <h3>{t('local')}</h3>
        <p>{t('trust')}</p>
        <div className={css.row}>
          {state?.enabled ? action('stop') : action('enable')}
          {action('status')}
        </div>
        {problem && <p role="alert">{t('phoneError')}</p>}
        {state?.enabled && (
          <>
            <p>{t('certificate')}</p>
            <code>{state.certificate}</code>
            <div className={css.row}>{action('export')}</div>
            <code>{state.fingerprint}</code>
            <p>
              {state.address} · {state.expires}
            </p>
          </>
        )}
      </section>
      {state?.enabled && (
        <>
          <section>
            <h3>{t('subscription')}</h3>
            <p>{t('subscriptionHelp')}</p>
            {state.calendar && (
              <>
                <img alt={t('subscription')} src={state.calendarQr} />
                <code>{state.calendar}</code>
              </>
            )}
            <div className={css.row}>
              {action('calendar')}
              {state.calendar && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void navigator.clipboard.writeText(state.calendar).then(
                        () => notice('copied'),
                        () => fail(true),
                      )
                    }
                  >
                    {t('copy')}
                  </Button>
                  {action('revoke')}
                </>
              )}
            </div>
            {feedback === 'copied' && <p role="status">{t(feedback)}</p>}
          </section>
          <section>
            <h3>{t('push')}</h3>
            <p>{t('guide')}</p>
            {state.code && (
              <>
                <img alt={t('pair')} src={state.pairQr} />
                <code>{state.code}</code>
              </>
            )}
            {state.pending && <p>{t('pending')}</p>}
            {state.paired && <p>{t('paired')}</p>}
            <div className={css.row}>
              {state.pending ? action('confirm') : action('pair')}
              {action('status')}
              {state.paired && (
                <>
                  {action('test')}
                  {action('unlink')}
                </>
              )}
            </div>
            {feedback === 'sent' && <p role="status">{t(feedback)}</p>}
            {state.failed && <p role="alert">{t('pushError')}</p>}
            <p>{t('routing')}</p>
            {(['task', 'todo', 'habit', 'expense', 'automation', 'workflow', 'other'] as const).map(k => (
              <div key={k} className={css.setting}>
                {t(k)}
                <Switch
                  label={t(k)}
                  checked={!state.disabled.includes(k)}
                  disabled={busy}
                  onChange={on => void run((on ? 'on:' : 'off:') + k)}
                />
              </div>
            ))}
            {!state.disabled.includes('todo') && state.calendar && <p>{t('duplicate')}</p>}
          </section>
        </>
      )}
    </div>
  )
}
