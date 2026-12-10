/** Isolated native bridge observations with the real frame and window presenter. */
import { randomUUID } from 'node:crypto'
import { expect, vi } from 'vitest'
import type { DesktopBrowserBridge, DesktopBrowserLeaseId, DesktopBrowserReaderBridge, DesktopBrowserReservation,
  DesktopBrowserState } from '../src/types.ts'
import type { BrowserTabState } from '../src/client/contract/BrowserPersistence.ts'
import { createElectronPage } from '../src/client/apply.ts'
import { ElectronBrowserCoordinator } from '../src/client/electron/ElectronBrowserCoordinator.ts'

/** @returns one explicitly owned native page, without network, native processes or persistent state. */
export function electronFixture(initial?: BrowserTabState, readers?: DesktopBrowserReaderBridge) {
  const lease = randomUUID() as DesktopBrowserLeaseId
  let state: DesktopBrowserState = { sequence: 0, epoch: 0, url: 'about:blank', title: '', loading: false,
    ready: false, focused: false, canGoBack: false, canGoForward: false, error: null }
  const states = new Set<(state: DesktopBrowserState) => void>(), opens = new Set<(url: string) => void>()
  const reservation: DesktopBrowserReservation = { lease, state }
  const emit = (patch: Partial<DesktopBrowserState>): void => {
    state = { ...state, sequence: state.sequence + 1, ...patch }
    for (const listener of states) listener(state)
  }
  const bridge = {
    ...(readers ? { readers } : {}),
    acquire: vi.fn<DesktopBrowserBridge['acquire']>(async () => reservation),
    navigate: vi.fn<DesktopBrowserBridge['navigate']>(async (_lease, url) => {
      emit({ url, epoch: state.epoch + 1, title: 'Example', ready: true, loading: false, error: null })
    }),
    command: vi.fn<DesktopBrowserBridge['command']>(async () => {}),
    present: vi.fn<DesktopBrowserBridge['present']>(async () => {}),
    capture: vi.fn<DesktopBrowserBridge['capture']>(async target => ({ status: 'captured', lease: target,
      url: state.url, epoch: state.epoch, dataUrl: 'data:image/png;base64,aW1hZ2U=' })),
    release: vi.fn<DesktopBrowserBridge['release']>(async () => {}),
    onStateChanged: vi.fn<DesktopBrowserBridge['onStateChanged']>((_lease, listener) => {
      states.add(listener); return () => { states.delete(listener) }
    }),
    onOpenRequested: vi.fn<DesktopBrowserBridge['onOpenRequested']>((_lease, listener) => {
      opens.add(listener); return () => { opens.delete(listener) }
    }),
  } satisfies DesktopBrowserBridge
  const coordinator = new ElectronBrowserCoordinator(bridge, window)
  const persist = vi.fn(), openRequested = vi.fn(), focused = vi.fn()
  const page = createElectronPage({ initial, persist, openRequested, focused }, bridge, coordinator)
  const host = document.createElement('div')
  host.id = 'browser-' + lease
  host.getBoundingClientRect = () => new DOMRect(10, 10, 400, 300)
  document.body.append(host)
  return {
    ...page, bridge, coordinator, persist, openRequested, focused, opens, states, host, reservation, emit,
    mount: () => page.presentation.mount(host.id),
    async ready() {
      await vi.waitFor(() => { expect(bridge.navigate).toHaveBeenCalled() })
      await coordinator.flush()
      return state
    },
    get native() { return state },
    async dispose() {
      await page.frame.dispose()
      await coordinator.dispose()
      host.remove()
    },
  }
}
