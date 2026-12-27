/** Platform bridge abstraction separating Tauri v2 iOS native transport from browser preview/E2E harnesses. */
import type { ClientTransportHooks } from '@deepseek-ai/dsh-client-connection/client'
import type { ClientFileUploadHooks } from '@deepseek-ai/dsh-client-file-upload/types'
import type { PairedHost, PairedHostDirectory } from '@deepseek-ai/dsh-true-north-client-core/pairing'

/** Native TLS probe result used before TOFU confirmation on plain LAN links. */
export interface TlsProbeResult {
  readonly origin: string
  readonly systemTrusted: boolean
  readonly caFingerprint256: string | null
  readonly caFingerprintFormatted: string | null
  readonly chainLength: number
}

/** Result of checking an enrolled companion device session against `/auth/session`. */
export interface SessionCheckResult {
  readonly authenticated: boolean
  readonly status: number
  readonly revision: string | null
}

/** Companion app version and host OS platform facts. */
export interface MobileAppInfo {
  readonly version: string
  readonly platform: string
}

/** Parameters required to exchange a one-use invitation token with a desktop host. */
export interface PairExchangeRequest {
  readonly origin: string
  readonly token: string
  readonly name: string
  readonly caFingerprint256?: string
}

/** Active host transport hooks installed into the UI-free DSH client runtime. */
export interface ActiveHostTransport {
  readonly transport: ClientTransportHooks
  readonly fileUpload: ClientFileUploadHooks
  dispose(): void
}

/** Unified mobile host-management and authenticated transport bridge. */
export interface MobileBridge {
  readonly isNativeTauri: boolean
  readonly scanner?: {
    requestAccess(): Promise<boolean>
    scan(): Promise<string>
    cancel(): Promise<void>
  }
  appInfo(): Promise<MobileAppInfo>
  listHosts(): Promise<PairedHostDirectory>
  selectHost(hostId: string | null): Promise<PairedHostDirectory>
  renameHost(hostId: string, name: string): Promise<PairedHostDirectory>
  removeHost(hostId: string): Promise<PairedHostDirectory>
  probeTls(origin: string): Promise<TlsProbeResult>
  exchangePairing(input: PairExchangeRequest): Promise<PairedHost>
  verifySession(hostId: string): Promise<SessionCheckResult>
  logoutHost(hostId: string): Promise<PairedHostDirectory>
  createTransport(host: PairedHost, onUnauthorized: () => void): ActiveHostTransport
  openExternalUrl(url: string): void
}
