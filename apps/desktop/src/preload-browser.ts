/** Lease-scoped browser operations and one main-process event subscription per window. */
import { ipcRenderer } from 'electron'
import { z } from 'zod'
import type {
  DesktopBrowserBridge, DesktopBrowserCaptureResult, DesktopBrowserLeaseId, DesktopBrowserState,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC, type DshDesktopProductApi } from './ipc.ts'

const leaseSchema = z.string().min(1).transform(value => value as DesktopBrowserLeaseId)
const stateSchema: z.ZodType<DesktopBrowserState> = z.object({
  sequence: z.number().int().nonnegative(), epoch: z.number().int().nonnegative(),
  url: z.string(), title: z.string(), loading: z.boolean(), ready: z.boolean(), focused: z.boolean(),
  canGoBack: z.boolean(), canGoForward: z.boolean(),
  error: z.object({ code: z.number(), description: z.string() }).strict().nullable(),
}).strict()
const reservationSchema = z.object({ lease: leaseSchema, state: stateSchema }).strict()
const stateEventSchema = z.object({ lease: leaseSchema, state: stateSchema }).strict()
const captureSchema: z.ZodType<DesktopBrowserCaptureResult> = z.union([
  z.object({ status: z.literal('captured'), lease: leaseSchema, url: z.string(),
    epoch: z.number().int().nonnegative(), dataUrl: z.string().startsWith('data:image/png;base64,') }).strict(),
  z.object({ status: z.enum(['cancelled', 'unavailable']) }).strict(),
  z.object({ status: z.literal('failed'), code: z.string() }).strict(),
])

/** @returns browser operations that expose neither IPC nor Electron objects. */
export function createDesktopBrowserBridge(): Required<DesktopBrowserBridge> {
  const listeners = new Map<DesktopBrowserLeaseId, Set<(url: string) => void>>()
  const states = new Map<DesktopBrowserLeaseId, Set<(state: DesktopBrowserState) => void>>()
  ipcRenderer.on(DESKTOP_IPC.browserStateChanged, (_event, input: unknown) => {
    const parsed = stateEventSchema.safeParse(input)
    if (!parsed.success) { console.error('Desktop browser state message is invalid', parsed.error); return }
    const callbacks = states.get(parsed.data.lease)
    if (callbacks === undefined) return
    for (const callback of [...callbacks]) {
      try { callback(parsed.data.state) }
      catch (error) { console.error('Desktop browser state handler failed', error) }
    }
  })
  ipcRenderer.on(DESKTOP_IPC.browserOpenRequested, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('url' in request)
      || typeof request.lease !== 'string' || typeof request.url !== 'string') return
    const callbacks = listeners.get(request.lease as DesktopBrowserLeaseId)
    if (callbacks === undefined) return
    for (const callback of [...callbacks]) {
      try { callback(request.url) }
      catch (error) { console.error('Desktop browser link handler failed', error) }
    }
  })
  return {
    readers: {
      describe: lease => ipcRenderer.invoke(DESKTOP_IPC.browserReadDescribe, lease) as
        ReturnType<NonNullable<DesktopBrowserBridge['readers']>['describe']>,
      read: request => ipcRenderer.invoke(DESKTOP_IPC.browserRead, request) as
        ReturnType<NonNullable<DesktopBrowserBridge['readers']>['read']>,
      cancel: id => ipcRenderer.invoke(DESKTOP_IPC.browserReadCancel, id) as Promise<void>,
    },
    acquire: async () => reservationSchema.parse(await ipcRenderer.invoke(DESKTOP_IPC.browserAcquire)),
    navigate: (lease, url) => ipcRenderer.invoke(DESKTOP_IPC.browserNavigate, lease, url) as Promise<void>,
    command: (lease, command) => ipcRenderer.invoke(DESKTOP_IPC.browserCommand, lease, command) as Promise<void>,
    present: batch => ipcRenderer.invoke(DESKTOP_IPC.browserPresent, batch) as Promise<void>,
    capture: async lease => captureSchema.parse(await ipcRenderer.invoke(DESKTOP_IPC.browserCapture, lease)),
    async release(lease) {
      try { await ipcRenderer.invoke(DESKTOP_IPC.browserRelease, lease) }
      finally { listeners.delete(lease); states.delete(lease) }
    },
    onStateChanged(lease, listener) {
      let callbacks = states.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); states.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && states.get(lease) === callbacks) states.delete(lease)
      }
    },
    onOpenRequested(lease, listener) {
      let callbacks = listeners.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); listeners.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && listeners.get(lease) === callbacks) listeners.delete(lease)
      }
    },
  }
}

/** @returns Controls for the calling window's staged video, without file paths. */
export function createLibraryVideoBridge(): DshDesktopProductApi['libraryVideo'] {
  return {
    status: () => ipcRenderer.invoke(DESKTOP_IPC.libraryVideoStatus) as ReturnType<DshDesktopProductApi['libraryVideo']['status']>,
    discard: id => ipcRenderer.invoke(DESKTOP_IPC.libraryVideoDiscard, id) as Promise<boolean>,
    save: (id, submitted) => ipcRenderer.invoke(DESKTOP_IPC.libraryVideoSave, id, submitted) as
      ReturnType<DshDesktopProductApi['libraryVideo']['save']>,
  }
}
