/** Host-managed HTTPS listeners and the current browser's sign-out control. */
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { NotificationLocaleKey } from './locales.ts'
import css from './PhoneSettings.module.css'

const status = z.object({
  port: z.int(),
  interfaces: z.array(z.object({ name: z.string(), address: z.ipv4() })),
  fingerprint: z.string().optional(),
  exported: z.string().optional(),
  endpoints: z.array(z.object({
    origin: z.url(), port: z.int(), active: z.boolean(), issue: z.string().optional(), kind: z.string(),
  })),
  invitation: z.object({ url: z.url(), expiresAt: z.int(), id: z.string() }).optional(),
  devices: z.array(z.object({
    id: z.uuid(), online: z.boolean(), origin: z.url(), name: z.string(), expiresAt: z.int(), lastSeen: z.int().optional(),
  })),
})
type Status = z.infer<typeof status>

/**
 * Offer only browser-local actions on enrolled devices.
 * @param props - Client locale and carrier identity.
 * @returns Settings content for the current carrier.
 */
export function RemoteSettings({ t, device }: PropsLocale<'trueNorthNotifications'> & InjectFace<{ device: boolean }>) {
  const [state, set] = useState<Status>()
  const [busy, lock] = useState(false)
  const [feedback, notice] = useState<'copied' | 'remoteError'>()
  const [kind, mode] = useState('local')
  const [confirm, ask] = useState(false)
  const [invitation, show] = useState<Status['invitation']>()
  const [now, tick] = useState(Date.now)
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      notice('copied')
    } catch (_error) {
      notice('remoteError')
    }
  }
  const run = useCallback(async (action: string, args: object = {}) => {
    lock(true)
    notice(undefined)
    ask(false)
    try {
      const response = await fetch(device ? 'auth/logout' : 'api/remote-access', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...args }),
        redirect: 'error', cache: 'no-store',
      })
      if (!response.ok) throw new Error('Remote access request failed')
      if (device) {
        location.replace('/pair')
        return
      }
      const data = status.parse(await response.json())
      set(data)
      if (data.invitation) {
        tick(Date.now())
        show(data.invitation)
        await copy(data.invitation.url)
      } else if (['cancel', 'stop', 'disable', 'enable', 'revoke'].includes(action)) show(undefined)
    } catch (_error) {
      notice('remoteError')
    } finally {
      lock(false)
    }
  }, [device])
  useEffect(() => { if (!device) void run('status') }, [device, run])
  useEffect(() => {
    if (!invitation) return
    const timer = setInterval(() => {
      tick(Date.now())
      if (Date.now() >= invitation.expiresAt) show(undefined)
    }, 1000)
    return () => { clearInterval(timer) }
  }, [invitation])
  const button = (label: NotificationLocaleKey, click: () => void) =>
    <Button size="sm" variant="outline" disabled={busy} onClick={click}>{t(label)}</Button>
  const feedbackRow = feedback && <p role="status">{t(feedback)}</p>
  if (device) return <div className={css.page}><section>
    <h3>{location.origin}</h3><p>{t('install')}</p>
    <div className={css.row}>{button('logout', () => void run('logout'))}</div>{feedbackRow}
  </section></div>
  return <div className={css.page}>
    <section>
      <div className={css.setting}><h3>{t('remote')}</h3>{button('status', () => void run('status'))}</div>
      <p>{t('remoteHelp')}</p>
      {state && <form className={css.remote} onSubmit={(event) => {
        event.preventDefault()
        const fields = Object.fromEntries(new FormData(event.currentTarget))
        void run('enable', { endpoint: { ...fields, kind, port: Number(fields.port) } })
      }}>
        <label>{t('mode')}<select value={kind} onChange={(event) => { mode(event.target.value) }}>
          <option value="local">{t('lan')}</option><option value="custom">{t('custom')}</option>
          <option value="tailscale-serve">{t('serve')}</option>
        </select></label>
        {kind === 'tailscale-serve' ? <p>{t('serveHelp')}</p> :
          <label>{t('network')}<select required name="address">
            {state.interfaces.map(row => <option key={row.address} value={row.address}>{row.address} · {row.name}</option>)}
          </select></label>}
        {kind !== 'local' && <label>{t('domain')}<input name="domain" required /></label>}
        {kind === 'custom' && <>
          <label>{t('certFile')}<input name="certFile" required /></label>
          <label>{t('keyFile')}<input name="keyFile" required /></label>
        </>}
        <label>{t('port')}<input type="number" name="port" min={1} max={65535} required defaultValue={state.port} /></label>
        <div className={css.row}><Button size="sm" type="submit" disabled={busy}>{t('add')}</Button></div>
      </form>}
      {state?.endpoints.map(item => <div key={item.origin}>
        <code>{item.origin}</code>
        {item.kind === 'tailscale-serve' && <p><code>{t('serveCommand', { port: String(item.port) })}</code></p>}
        {item.issue && <p role="alert">{t(item.issue === 'interface' ? 'interfaceError' : item.issue === 'port' ? 'portError' : 'listenerError')}</p>}
        <div className={css.row}>
          {item.active && button('copy', () => void copy(item.origin))}
          {item.active && button('invite', () => void run('invite', { origin: item.origin }))}
          {button('disable', () => void run('disable', { origin: item.origin }))}
        </div>
      </div>)}
      {invitation && <div>
        <p>{t('linkExpires', { count: Math.max(0, Math.ceil((invitation.expiresAt - now) / 1000)) })}</p>
        {feedback === 'remoteError' && <code>{invitation.url}</code>}
        {button('cancelLink', () => void run('cancel', { id: invitation.id }))}
      </div>}
      {feedbackRow}
      {!!state?.endpoints.length && <div className={css.row}>{button('stopAll', () => void run('stop'))}</div>}
    </section>
    {state?.fingerprint && <section>
      <p>{t('caHelp')}</p><code>{state.fingerprint}</code>
      <div className={css.row}>{button('exportCa', () => void run('export'))}</div>
      {state.exported && <code>{state.exported}</code>}
    </section>}
    {state && <section>
      <h3>{t('devices')}</h3>
      {!state.devices.length ? <p>{t('none')}</p> : state.devices.map(row => <form key={row.id + row.name} className={css.remote}
        onSubmit={(event) => {
          event.preventDefault()
          void run('rename', { id: row.id, name: new FormData(event.currentTarget).get('name') })
        }}>
        <label>{t('deviceName')}<input name="name" required maxLength={128} defaultValue={row.name} /></label>
        <p>{row.origin} · {t(row.online ? 'online' : 'offline')}</p>
        {row.lastSeen && <p>{t('lastSeen')} · {new Date(row.lastSeen).toLocaleString()}</p>}
        <p>{t('expires')} · {new Date(row.expiresAt).toLocaleString()}</p>
        <div className={css.row}>
          <Button size="sm" type="submit" disabled={busy}>{t('rename')}</Button>
          {button('forget', () => void run('revoke', { id: row.id }))}
        </div>
      </form>)}
      {!!state.devices.length && <div className={css.row}>
        {confirm ? <>{button('confirmAll', () => void run('revoke', { id: 'all' }))}{button('cancel', () => { ask(false) })}</>
          : button('forgetAll', () => { ask(true) })}
      </div>}
    </section>}
  </div>
}
