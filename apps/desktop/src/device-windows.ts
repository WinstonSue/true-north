/** Remote windows keep separate browser sessions and never load the local desktop preload. */
import { BrowserWindow, dialog, ipcMain, Menu, session, type MenuItemConstructorOptions } from 'electron'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { z } from 'zod'
import { desktopInvitation, deviceDirectory } from './device-directory.ts'

type Directory = z.infer<typeof deviceDirectory>
type Device = Directory['devices'][number]
const labels = {
  en: { device: 'Device', local: 'This computer', add: 'Add or reconnect device…', link: 'One-time HTTPS invitation', name: 'Device name', remove: 'Remove device', rename: 'Rename device', cancel: 'Cancel', save: 'Save', retry: 'Offline · Retrying', auth: 'Pair again', error: 'Could not save or open this device. Check the invitation and settings.', forget: 'Remove this connection and its local login? Save any drafts first.', connect: 'Connect', manage: 'Manage devices' },
  zh: { device: '设备', local: '本机', add: '添加或重新配对设备…', link: '一次性 HTTPS 邀请链接', name: '设备名称', remove: '移除设备', rename: '重命名设备', cancel: '取消', save: '保存', retry: '设备离线，正在重连', auth: '请重新配对', error: '无法保存或打开设备，请检查邀请链接和设备设置。', forget: '移除连接并清除此设备的本地登录？请先保存草稿。', connect: '连接', manage: '管理设备' },
}

type Copy = typeof labels.en
async function promptDevice(t: Copy, rename?: Device): Promise<string | undefined> {
  const window = new BrowserWindow({ width: 480, height: 200, resizable: false, autoHideMenuBar: true,
    title: rename ? t.rename : t.add, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const markup = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
    <style>body{font:14px system-ui;color-scheme:light dark;background:Canvas;color:CanvasText;margin:20px}input{display:block;width:100%;padding:7px;margin:10px 0 16px}button{font:inherit;padding:4px 14px;margin-left:8px}footer{text-align:right}</style>
    <form><label>${rename ? t.name : t.link}<input required autofocus autocomplete="off" type="${rename ? 'text' : 'password'}"></label>
    <footer><button type="button">${t.cancel}</button><button>${rename ? t.save : t.connect}</button></footer></form>`
  try {
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(markup))
    const result: unknown = await Promise.race([
      new Promise<void>(resolve => window.once('closed', () => { resolve() })),
      window.webContents.executeJavaScript(`new Promise(resolve => {
        document.querySelector('button').onclick = () => resolve(null)
        document.querySelector('form').onsubmit = event => { event.preventDefault(); resolve(document.querySelector('input').value.trim()) }
      })`),
    ])
    return typeof result === 'string' ? result : undefined
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
}

/** Own the active environment and retain hidden windows for unfinished edits. */
export class DeviceWindows {
  private state: Directory = { selected: null, devices: [] }
  private readonly windows = new Map<string, BrowserWindow>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private busy = false
  private stopped = false

  constructor(private readonly file: string, private readonly local: () => BrowserWindow | undefined,
    private readonly chinese: () => boolean, private readonly blocked: () => boolean,
    private readonly bindPreview: (window: BrowserWindow, origin: string) => void) {
    ipcMain.on('device-picker', (event, x?: number, y?: number) => {
      const owner = [this.local(), ...this.windows.values()].find(w => w && !w.isDestroyed() && w.webContents === event.sender)
      if (!owner || this.stopped || event.senderFrame !== owner.webContents.mainFrame) return
      if (x === undefined) { this.label(owner); return }
      if (!owner.isVisible() || this.blocked() || !Number.isFinite(x) || y === undefined || !Number.isFinite(y)) return
      const zoom = owner.webContents.getZoomFactor()
      Menu.buildFromTemplate(this.items()).popup({ window: owner, x: Math.round(x * zoom), y: Math.round(y * zoom) })
    })
  }

  private label(window: BrowserWindow) {
    const remote = this.state.devices.find(item => this.windows.get(item.id) === window)
    window.webContents.send('device-label', this.t.device, remote?.name ?? this.t.local)
  }

  /** Keep the visible name in sync after renaming or changing locale. */
  refresh(): void {
    for (const window of [this.local(), ...this.windows.values()])
      if (window && !window.isDestroyed()) this.label(window)
  }

  private get t(): Copy { return this.chinese() ? labels.zh : labels.en }
  private get selected() { return this.state.devices.find(item => item.id === this.state.selected) }

  /** Read the last selection before making the local workspace visible. */
  async initialize(): Promise<void> {
    let raw: string
    try { raw = await readFile(this.file, 'utf8') } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
    this.state = deviceDirectory.parse(JSON.parse(raw))
    this.refresh()
  }

  /** Show only the selected remote when starting after a restart. */
  async restore(): Promise<boolean> {
    if (!this.selected) return false
    await this.show(this.selected)
    return true
  }

  /** Focus the current remote without redirecting a local operation. */
  focus(): boolean {
    if (!this.selected) return false
    const remote = this.windows.get(this.selected.id)
    if (remote) remote.show()
    else this.run(async () => { await this.restore() })
    return true
  }

  private run(task: () => Promise<void>) {
    if (this.blocked() || this.stopped || this.busy) return
    this.busy = true
    void task().catch(() => {
      if (!this.stopped) dialog.showErrorBox(this.t.device, this.t.error)
    }).finally(() => { this.busy = false })
  }

  private async save(next: Directory) {
    const validated = deviceDirectory.parse(next)
    await writeFileAtomic(this.file, JSON.stringify(validated) + '\n', { mode: 0o600 })
    this.state = validated
    this.refresh()
  }

  private async choose(device?: Device, invitation?: URL) {
    await this.save({ selected: device?.id ?? null, devices: device && !this.state.devices.includes(device)
      ? [...this.state.devices, device] : this.state.devices })
    if (this.stopped || this.blocked()) return
    for (const window of this.windows.values()) window.hide()
    if (device) await this.show(device, invitation)
    else this.local()?.show()
  }

  private async show(device: Device, invitation?: URL) {
    this.local()?.hide()
    let window = this.windows.get(device.id)
    if (!window) {
      const partition = session.fromPartition('persist:tn-device-' + device.id)
      partition.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
      partition.setPermissionCheckHandler(() => false)
      const host = new URL(device.origin).hostname
      partition.webRequest.onBeforeRequest((details, callback) => {
        const target = new URL(details.url)
        if (target.protocol === 'wss:') target.protocol = 'https:'
        callback({ cancel: !['blob:', 'data:', 'about:'].includes(target.protocol) && target.origin !== device.origin })
      })
      if (host.endsWith('.ts.net') || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)\d+(\.\d+){1,2}$/u.test(host))
        await partition.setProxy({ mode: 'direct' })
      if (this.stopped || this.blocked()) return
      const remote = new BrowserWindow({ title: device.name, width: 1220, height: 820, show: false,
        webPreferences: { session: partition, preload: fileURLToPath(new URL('./preload-device.cjs', import.meta.url)), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false } })
      window = remote
      this.windows.set(device.id, remote)
      this.bindPreview(remote, device.origin)
      const web = remote.webContents
      web.setWindowOpenHandler(() => ({ action: 'deny' }))
      web.on('will-navigate', (e) => { if (new URL(e.url).origin !== device.origin) e.preventDefault() })
      web.on('will-redirect', (e) => { if (new URL(e.url).origin !== device.origin) e.preventDefault() })
      remote.on('page-title-updated', (event) => { event.preventDefault() })
      remote.on('close', (event) => {
        if (!this.stopped) { event.preventDefault(); remote.hide() }
      })
      remote.on('closed', () => { this.cancel(device.id); this.windows.delete(device.id) })
      web.on('did-navigate', (_event, url, code) => {
        if (url === device.origin + '/') {
          this.cancel(device.id)
          remote.setTitle(code === 401 ? this.t.auth : this.state.devices.find(row => row.id === device.id)?.name ?? host)
        }
      })
      web.on('did-fail-load', (_event, code, _reason, _url, main) => {
        if (!main || code === -3 || this.stopped || remote.isDestroyed()) return
        this.cancel(device.id)
        remote.setTitle(device.name + ' · ' + this.t.retry)
        this.load(remote, 'data:text/html;charset=utf-8,' + encodeURIComponent(
          `<meta charset="utf-8"><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:15px system-ui;display:grid;place-items:center;height:90vh}</style>${this.t.retry}`))
        this.timers.set(device.id, setTimeout(() => { this.load(remote, device.origin) }, 5000))
      })
    }
    const retry = this.timers.has(device.id)
    this.cancel(device.id)
    if (retry || invitation || !window.webContents.getURL() || window.webContents.getURL() === 'about:blank')
      this.load(window, invitation?.href ?? device.origin)
    window.show()
  }

  private load(window: BrowserWindow, url: string) {
    if (!window.isDestroyed()) void window.loadURL(url).catch(() => {
      // did-fail-load owns retries. Never print the invitation URL.
    })
  }

  private cancel(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
  }

  private items(): MenuItemConstructorOptions[] {
    const t = this.t
    return [
      { label: t.local, type: 'radio', checked: !this.selected, click: () => { this.run(() => this.choose()) } },
      ...this.state.devices.map((item): MenuItemConstructorOptions => ({
        type: 'radio', label: item.name, checked: item === this.selected, sublabel: item.origin,
        click: () => { this.run(() => this.choose(item)) },
      })),
      { type: 'separator' },
      { label: t.add, click: () => { this.run(async () => {
        const text = await promptDevice(t)
        if (!text) return
        const invite = desktopInvitation(text)
        if (!invite) throw new Error('Invalid invitation')
        const existing = this.state.devices.find(item => item.origin === invite.origin)
        await this.choose(existing ?? { id: randomUUID(), origin: invite.origin, name: invite.host }, invite)
      }) } },
      { label: t.manage, enabled: this.state.devices.length > 0, submenu: this.state.devices.map(item => ({
        label: item.name, submenu: [
          { label: t.rename, click: () => { this.run(async () => {
            const name = await promptDevice(t, item)
            if (!name) return
            await this.save({ ...this.state, devices: this.state.devices.map(row => row === item ? { ...row, name } : row) })
            this.windows.get(item.id)?.setTitle(name)
          }) } },
          { label: t.remove, click: () => { this.run(async () => {
            const result = await dialog.showMessageBox({ message: t.forget, detail: item.origin,
              buttons: [t.cancel, t.remove], defaultId: 0, cancelId: 0 })
            if (result.response !== 1) return
            const active = item === this.selected
            await this.save({ selected: active ? null : this.state.selected, devices: this.state.devices.filter(row => row !== item) })
            this.windows.get(item.id)?.destroy()
            if (active) this.local()?.show()
            await session.fromPartition('persist:tn-device-' + item.id).clearStorageData()
          }) } },
        ],
      })) },
    ]
  }

  /** Stop retries and release all remote renderers before application exit. */
  dispose(): void {
    this.stopped = true
    for (const window of this.windows.values()) window.destroy()
    for (const timer of this.timers.values()) clearTimeout(timer)
  }
}
