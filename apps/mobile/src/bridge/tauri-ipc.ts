/** Minimal zero-dependency Tauri v2 IPC wrapper over window.__TAURI_INTERNALS__. */

interface TauriInternals {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>
  transformCallback(callback?: (response: unknown) => void, once?: boolean): number
  unregisterCallback?: (id: number) => void
}

interface TauriEventPayload {
  readonly event: string
  readonly id: number
  readonly payload: unknown
}

function internals(): TauriInternals | undefined {
  return (globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__
}

/** Return true when running inside a Tauri v2 WebView. */
export function isTauriRuntime(): boolean {
  return typeof internals()?.invoke === 'function'
}

/** Invoke a Tauri v2 Rust command by name. */
export async function tauriInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const api = internals()
  if (!api) throw new Error('Tauri runtime is unavailable')
  return api.invoke<T>(cmd, args)
}

/** Subscribe to a Tauri v2 backend event channel and return an async unlisten disposer. */
export async function tauriListen(
  event: string,
  handler: (payload: unknown) => void,
): Promise<() => Promise<void>> {
  const api = internals()
  if (!api) return async () => {}
  const callbackId = api.transformCallback((envelope) => {
    if (typeof envelope === 'object' && envelope !== null && 'payload' in envelope) {
      handler((envelope as TauriEventPayload).payload)
    }
  }, false)
  const eventId = await api.invoke<number>('plugin:event|listen', {
    event,
    target: { kind: 'Any' },
    handler: callbackId,
  })
  return async () => {
    try {
      await api.invoke('plugin:event|unlisten', { event, eventId })
    } finally {
      api.unregisterCallback?.(callbackId)
    }
  }
}
