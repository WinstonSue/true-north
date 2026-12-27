/** First-run and add-host pairing flow with QR/link parsing and LAN TLS CA TOFU verification. */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  formatFingerprint,
  isPrivateIpv4Origin,
  parsePairingInput,
} from '@deepseek-ai/dsh-true-north-client-core/pairing'
import type { TlsProbeResult } from '../../bridge/types.ts'
import { useMobileApp } from '../../runtime/app-controller.tsx'
import { Badge, BottomSheet, Button, ErrorBanner, TopBar } from '../../ui/Components.tsx'
import { BrandMark } from '../../ui/BrandMark.tsx'
import { IconQrScan, IconShield } from '../../ui/Icons.tsx'

// Keep small codes sharp without allocating a full-resolution camera frame in the WebView.
async function decodePhoto(file: File): Promise<string | undefined> {
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Canvas unavailable')
    const { default: jsQR } = await import('jsqr')
    const decode = (w: number, h: number, scale: number) => {
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      context.drawImage(image, Math.floor((width - w) / 2), Math.floor((height - h) / 2),
        w, h, 0, 0, canvas.width, canvas.height)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
      return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })?.data
    }
    const longest = Math.max(width, height)
    if (longest > 1600) {
      const center = decode(Math.min(width, 1440), Math.min(height, 1440), 1)
      if (center) return center
      const enlarged = decode(Math.min(width, 800), Math.min(height, 800), 2)
      if (enlarged) return enlarged
    }
    return decode(width, height, Math.min(1, 1600 / longest))
  } finally {
    canvas.width = canvas.height = 0
    URL.revokeObjectURL(url)
  }
}

export interface PairingScreenProps {
  readonly mode?: 'onboarding' | 'add-host'
  readonly onClose?: () => void
  readonly notice?: string | null
}

export function PairingScreen({ mode = 'onboarding', onClose, notice }: PairingScreenProps) {
  const { appInfo, bridge, pairHost, t, pushToast } = useMobileApp()
  const [rawInput, setRawInput] = useState('')
  const [deviceLabel, setDeviceLabel] = useState('')
  const camera = useRef<HTMLInputElement>(null)
  const [scanning, setScanning] = useState(false)
  const scanner = bridge.scanner
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingTofu, setPendingTofu] = useState<{
    readonly origin: string
    readonly token: string
    readonly name: string
    readonly probe: TlsProbeResult
  } | null>(null)

  const parsed = useMemo(() => parsePairingInput(rawInput), [rawInput])

  const defaultHostName = (origin: string): string => {
    try {
      return new URL(origin).hostname
    } catch {
      return 'True North'
    }
  }

  useEffect(() => {
    if (!scanning || !scanner) return
    document.documentElement.classList.add('tnm-scanning')
    let active = true
    let finished = false
    void scanner.scan().then((code) => {
      if (!active) return
      if (parsePairingInput(code)) setRawInput(code)
      else setError(t('pairWrongCode'))
    }).catch(() => {
      if (active) setError(t('pairScanError'))
    }).finally(() => {
      finished = true
      if (active) setScanning(false)
    })
    return () => {
      active = false
      document.documentElement.classList.remove('tnm-scanning')
      if (!finished) void scanner.cancel().catch(() => { pushToast(t('pairScanError'), 'danger') })
    }
  }, [scanning, scanner, t, pushToast])

  const startScan = async (): Promise<void> => {
    if (!scanner) return
    setError(null)
    setReading(true)
    try {
      if (await scanner.requestAccess()) {
        setRawInput('')
        setScanning(true)
      } else setError(t('pairPermission'))
    } catch {
      setError(t('pairScanError'))
    } finally {
      setReading(false)
    }
  }

  const readPhoto = async (file: File): Promise<void> => {
    setReading(true)
    setError(null)
    setRawInput('')
    try {
      const code = await decodePhoto(file)
      if (code && parsePairingInput(code)) setRawInput(code)
      else setError(t(code ? 'pairWrongCode' : 'pairPhotoFailed'))
    } catch {
      setError(t('pairPhotoUnreadable'))
    } finally {
      if (camera.current) camera.current.value = ''
      setReading(false)
    }
  }

  const handlePaste = async (): Promise<void> => {
    try {
      const text = await navigator.clipboard.readText()
      if (text.trim()) { setError(null); setRawInput(text.trim()) }
    } catch (_err) {
      pushToast(t('pairPasteHelp'), 'danger')
    }
  }

  const completeExchange = async (
    origin: string,
    token: string,
    name: string,
    caFingerprint256?: string,
  ): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await pairHost({
        origin,
        token,
        name,
        ...(caFingerprint256 ? { caFingerprint256 } : {}),
      })
      setPendingTofu(null)
      setRawInput('')
      setDeviceLabel('')
      onClose?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('pairFailed'))
    } finally {
      setBusy(false)
    }
  }

  const handleSubmit = async (): Promise<void> => {
    if (!parsed) {
      setError(t('pairInvalidInput'))
      return
    }
    setError(null)
    const label = deviceLabel.trim() || defaultHostName(parsed.origin)

    // Embedded fingerprint in `truenorth-pair://v1` is already verified by scanning/copying from Host.
    if (parsed.caFingerprint256) {
      await completeExchange(parsed.origin, parsed.token, label, parsed.caFingerprint256)
      return
    }

    // In Tauri native runtime, probe HTTPS TLS first so LAN self-signed certs prompt explicit TOFU confirmation.
    if (bridge.isNativeTauri && parsed.origin.startsWith('https://')) {
      setBusy(true)
      try {
        const probe = await bridge.probeTls(parsed.origin)
        if (!probe.systemTrusted && probe.caFingerprint256) {
          setPendingTofu({ origin: parsed.origin, token: parsed.token, name: label, probe })
          setBusy(false)
          return
        }
      } catch (err) {
        setBusy(false)
        setError(err instanceof Error ? err.message : t('pairFailed'))
        return
      }
      setBusy(false)
    }

    await completeExchange(parsed.origin, parsed.token, label)
  }

  if (scanning) return (
    <div className="tnm-scanner">
      <div className="tnm-card tnm-stack">
        <span>{t('pairAim')}</span>
        <Button block onClick={() => { setScanning(false) }}>{t('cancel')}</Button>
      </div>
    </div>
  )

  return (
    <div className="tnm-shell tnm-page" data-platform={appInfo.platform}>
      {mode === 'add-host' ? (
        <TopBar title={t('pairAddTitle')} onBack={onClose} />
      ) : (
        <TopBar title={t('appName')} subtitle={t(appInfo.platform === 'android' ? 'androidSubtitle' : 'appSubtitle')} />
      )}

      <div className="tnm-scroll">
        <div className="tnm-stack-lg">
          {mode === 'onboarding' ? (
            <div className="tnm-pairing-hero">
              <BrandMark size={64} />
              <h2 className="tnm-pairing-title">{t('pairTitle')}</h2>
              <p className="tnm-pairing-subtitle">{t('pairSubtitle')}</p>
            </div>
          ) : (
            <p className="tnm-subtitle">{t('pairSubtitle')}</p>
          )}

          {notice ? <ErrorBanner message={notice} /> : null}
          {error ? <ErrorBanner message={error} /> : null}

          <div className="tnm-card tnm-stack-lg">
            {scanner && (
              <Button block variant="primary" disabled={reading || busy} onClick={() => { void startScan() }}>
                <IconQrScan size={16} />
                {t('pairScan')}
              </Button>
            )}
            <input
              ref={camera}
              hidden
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                if (file) void readPhoto(file)
              }}
            />
            <Button block disabled={reading || busy} onClick={() => camera.current?.click()}>
              {reading ? t('pairPhotoReading') : t('pairPhoto')}
            </Button>
            <div className="tnm-field">
              <div className="tnm-row-between">
                <label className="tnm-label" htmlFor="tnm-pair-input">
                  {t('pairInputLabel')}
                </label>
                {typeof navigator !== 'undefined' && 'clipboard' in navigator ? (
                  <Button size="sm" variant="ghost" disabled={reading || busy} onClick={() => { void handlePaste() }}>
                    {t('pairPasteButton')}
                  </Button>
                ) : null}
              </div>
              <textarea
                id="tnm-pair-input"
                disabled={reading || busy}
                className="tnm-textarea tnm-mono"
                placeholder={t('pairInputPlaceholder')}
                value={rawInput}
                onChange={(event) => {
                  setRawInput(event.target.value)
                  setError(null)
                }}
              />
            </div>

            {parsed ? (
              <div className="tnm-stack" style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--tnm-surface-muted)' }}>
                <div className="tnm-row-between">
                  <span className="tnm-meta">{t('pairParsedOrigin')}</span>
                  <span className="tnm-mono">{parsed.origin}</span>
                </div>
                <div className="tnm-row">
                  <IconShield size={15} />
                  <Badge tone={parsed.caFingerprint256 ? 'success' : isPrivateIpv4Origin(parsed.origin) ? 'warning' : 'info'}>
                    {parsed.caFingerprint256
                      ? t('pairPinnedInCode')
                      : isPrivateIpv4Origin(parsed.origin)
                        ? t('pairNeedsProbe')
                        : t('pairHttpsTrusted')}
                  </Badge>
                </div>
                {parsed.caFingerprint256 ? (
                  <span className="tnm-mono tnm-meta">
                    {formatFingerprint(parsed.caFingerprint256)}
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="tnm-field">
              <label className="tnm-label" htmlFor="tnm-pair-name">
                {t('pairNameLabel')} ({t('optional')})
              </label>
              <input
                id="tnm-pair-name"
                type="text"
                className="tnm-input"
                placeholder={t('pairNamePlaceholder')}
                value={deviceLabel}
                onChange={(event) => { setDeviceLabel(event.target.value) }}
              />
            </div>

            <Button
              variant="primary"
              block
              disabled={busy || !parsed}
              onClick={() => { void handleSubmit() }}
            >
              {busy ? t('pairWorking') : t('pairSubmit')}
            </Button>
          </div>
        </div>
      </div>

      <BottomSheet
        open={pendingTofu !== null}
        title={t('tofuTitle')}
        onClose={() => { setPendingTofu(null) }}
        footer={
          <>
            <Button block variant="secondary" onClick={() => { setPendingTofu(null) }}>
              {t('tofuDecline')}
            </Button>
            <Button
              block
              variant="primary"
              disabled={busy}
              onClick={() => {
                if (!pendingTofu?.probe.caFingerprint256) return
                void completeExchange(
                  pendingTofu.origin,
                  pendingTofu.token,
                  pendingTofu.name,
                  pendingTofu.probe.caFingerprint256,
                )
              }}
            >
              {t('tofuTrustAndPair')}
            </Button>
          </>
        }
      >
        {pendingTofu ? (
          <div className="tnm-stack-lg">
            <p className="tnm-subtitle">{t('tofuSubtitle')}</p>
            <div className="tnm-card tnm-stack">
              <span className="tnm-meta">{t('pairParsedOrigin')}</span>
              <span className="tnm-mono">{pendingTofu.origin}</span>
              <div className="tnm-divider" />
              <span className="tnm-meta">{t('tofuFingerprintLabel')}</span>
              <span className="tnm-mono">
                {pendingTofu.probe.caFingerprintFormatted
                  ?? (pendingTofu.probe.caFingerprint256 ? formatFingerprint(pendingTofu.probe.caFingerprint256) : '')}
              </span>
            </div>
          </div>
        ) : null}
      </BottomSheet>
    </div>
  )
}
