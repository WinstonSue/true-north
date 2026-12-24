/** Remote content has no access to the local workspace bridge. */
import { contextBridge } from 'electron'
import { createDesktopBrowserBridge } from './preload-browser.ts'
import { installDevicePicker } from './device-picker.ts'

if (process.isMainFrame) {
  installDevicePicker(true)
  if (location.protocol === 'https:' && location.pathname === '/') {
    const { acquire, navigate, command, present, release, onStateChanged, onOpenRequested } = createDesktopBrowserBridge()
    contextBridge.exposeInMainWorld('dshDesktop', {
      protocolVersion: 1,
      browser: { acquire, navigate, command, present, release, onStateChanged, onOpenRequested,
        capture: async () => ({ status: 'unavailable' }) },
    })
  }
}
