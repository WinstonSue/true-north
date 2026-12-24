/** Remote content has no access to the local workspace bridge. */
import { contextBridge } from 'electron'
import { createDesktopBrowserBridge, createLibraryVideoBridge } from './preload-browser.ts'
import { installDevicePicker } from './device-picker.ts'

if (process.isMainFrame) {
  installDevicePicker(true)
  if (location.protocol === 'https:' && location.pathname === '/') {
    let clickedAt = -Infinity
    window.addEventListener('click', (event) => {
      if (event.isTrusted && event.target instanceof Element && event.target.closest('button'))
        clickedAt = performance.now()
    }, true)
    const requireClick = () => {
      const elapsed = performance.now() - clickedAt
      clickedAt = -Infinity
      if (elapsed > 5000) throw new Error('Device capture requires a user action')
    }
    const browser = createDesktopBrowserBridge()
    const readers = browser.readers
    const video = createLibraryVideoBridge()
    contextBridge.exposeInMainWorld('dshDesktop', {
      protocolVersion: 1,
      browser: {
        ...browser, capture: async () => ({ status: 'unavailable' }),
        readers: {
          ...readers,
          read: (request: Parameters<typeof readers.read>[0]) => {
            requireClick()
            return readers.read(request)
          },
        },
      },
      libraryVideo: {
        ...video,
        save: (...args: Parameters<typeof video.save>) => {
          requireClick()
          return video.save(...args)
        },
      },
    })
  }
}
