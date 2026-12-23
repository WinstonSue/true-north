/** The native popup keeps the device directory outside the page's JavaScript context. */
import { ipcRenderer } from 'electron'

/**
 * Attach the current device button to the sidebar, including after a workspace remount.
 * @param remote Keep switching available on pairing and offline pages without a sidebar.
 */
export function installDevicePicker(remote: boolean): void {
  window.addEventListener('DOMContentLoaded', () => {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.devicePicker = ''
    button.setAttribute('aria-haspopup', 'menu')
    button.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/></svg><span></span><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m4 6 4 4 4-4"/></svg>'
    const name = button.querySelector('span')
    if (!name) throw new Error('Missing device label')
    name.style.cssText = 'flex:1;text-align:left;overflow:hidden;white-space:nowrap;text-overflow:ellipsis'
    const base = 'display:flex;align-items:center;justify-content:center;gap:8px;flex:none;margin:4px 8px;padding:0 8px;height:32px;border:none;border-radius:8px;font:500 13px system-ui;color:inherit;cursor:pointer;-webkit-app-region:no-drag;'
    const tint = 'color-mix(in srgb,currentColor 6%,transparent)'
    button.addEventListener('mouseenter', () => { button.style.backgroundColor = 'color-mix(in srgb,currentColor 12%,transparent)' })
    button.addEventListener('mouseleave', () => { button.style.backgroundColor = button.style.position ? 'Canvas' : button.style.width ? 'transparent' : tint })
    button.addEventListener('click', (event) => {
      if (!event.isTrusted) return
      const rect = button.getBoundingClientRect()
      ipcRenderer.send('device-picker', rect.left, rect.bottom + 3)
    })
    ipcRenderer.on('device-label', (_event, label: string, value: string) => {
      name.textContent = value
      button.title = label + ' · ' + value
      button.setAttribute('aria-label', button.title)
    })
    ipcRenderer.send('device-picker')
    const resize = new ResizeObserver(() => {
      const compact = button.offsetWidth < 90 && !button.style.position
      name.style.display = compact ? 'none' : 'block'
      button.lastElementChild?.setAttribute('width', compact ? '0' : '14')
      button.style.gap = compact ? '0' : '8px'
    })
    resize.observe(button)
    let anchor: Element | undefined
    const mount = () => {
      const opener = document.querySelector('[data-sidebar-opener]')
      if (opener) {
        if (opener.nextElementSibling !== button) {
          button.style.cssText = base + 'width:30px;height:28px;margin:0;padding:0;background:transparent'
          opener.after(button)
        }
        return
      }
      if (anchor?.isConnected && anchor.nextElementSibling === button) return
      const row = document.querySelector('[data-sidebar-toggle]')?.closest('[data-window-drag]')
      if (row) {
        anchor = row
        button.style.cssText = base + 'background:' + tint + ';align-self:stretch'
        row.after(button)
      } else if (remote && button.parentNode !== document.body) {
        button.style.cssText = base + 'position:fixed;top:10px;right:10px;max-width:240px;z-index:2147483647;background:Canvas;color:CanvasText;box-shadow:0 1px 6px #0002'
        document.body.append(button)
      }
    }
    mount()
    new MutationObserver(mount).observe(document.body, { childList: true, subtree: true })
  }, { once: true })
}
