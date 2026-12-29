/** Native release checks remain available before pairing and while the Host is offline. */
import { useEffect, useRef, useState } from 'react'
import { isTauriRuntime, tauriInvoke } from '../bridge/tauri-ipc.ts'
import { useMobileApp } from '../runtime/app-controller.tsx'
import { BottomSheet, Button } from './Components.tsx'

type Status = 'releaseChecking' | 'releaseCurrent' | 'releaseFailed' | 'releaseAvailable'
  | 'releaseBusy' | 'releaseWaiting' | 'releasePermission' | 'releaseRetry'

/** @returns The active release prompt or nothing after dismissal. */
export function ReleaseNotice() {
  const { t, appInfo } = useMobileApp()
  const [notice, setNotice] = useState<{ status: Status; version?: string }>()
  const shown = useRef('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!isTauriRuntime() || busy) return
    let disposed = false
    let pending = false
    let manual = false
    async function check(explicit: boolean) {
      if (explicit) {
        manual = true
        setNotice({ status: 'releaseChecking' })
      }
      if (pending || (!explicit && document.hidden)) return
      pending = true
      try {
        const version = await tauriInvoke<string | null>('check_release')
        if (disposed) return
        if (version && (manual || shown.current !== version)) {
          shown.current = version
          setNotice({ status: 'releaseAvailable', version })
        } else if (!version && manual) setNotice({ status: 'releaseCurrent' })
      } catch (error) {
        if (!disposed && manual) setNotice({ status: 'releaseFailed' })
        console.warn('Release check failed', error)
      } finally {
        pending = manual = false
      }
    }
    const automatic = () => { void check(false) }
    const explicit = () => { void check(true) }
    const timer = window.setInterval(automatic, 600_000)
    window.addEventListener('tnm-check-release', explicit)
    document.addEventListener('visibilitychange', automatic)
    automatic()
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener('tnm-check-release', explicit)
      document.removeEventListener('visibilitychange', automatic)
    }
  }, [busy])
  if (!notice) return null
  const { status, version } = notice
  const ios = appInfo.platform === 'ios'
  async function request() {
    if (!version || busy) return
    setBusy(true)
    setNotice({ status: 'releaseBusy' })
    try {
      await tauriInvoke('request_release', { version })
      setNotice(ios ? { status: 'releaseWaiting' } : undefined)
    } catch (error) {
      setNotice({ status: error === 'permission' ? 'releasePermission' : 'releaseRetry', version })
    } finally {
      setBusy(false)
    }
  }
  return (
    <BottomSheet open title={t('releaseCheck')} onClose={() => setNotice(undefined)}>
      <p role="status">{t(status)} {version}</p>
      {version && <Button variant="primary" block onClick={() => { void request() }}>
        {t(ios ? 'releaseInstall' : 'releaseDownload')}
      </Button>}
    </BottomSheet>
  )
}
