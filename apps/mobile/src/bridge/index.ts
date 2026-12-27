/** Select the active mobile bridge: injected test double, native Tauri v2, or browser preview. */
import { createBrowserBridge } from './browser-bridge.ts'
import { createTauriBridge } from './tauri-bridge.ts'
import { isTauriRuntime } from './tauri-ipc.ts'
import type { MobileBridge } from './types.ts'

export type {
  ActiveHostTransport,
  MobileAppInfo,
  MobileBridge,
  PairExchangeRequest,
  SessionCheckResult,
  TlsProbeResult,
} from './types.ts'

/** Resolve the singleton mobile bridge for the current host environment. */
export function resolveMobileBridge(): MobileBridge {
  const injected = (globalThis as { __TN_MOBILE_BRIDGE__?: MobileBridge }).__TN_MOBILE_BRIDGE__
  if (injected) return injected
  return isTauriRuntime() ? createTauriBridge() : createBrowserBridge()
}
