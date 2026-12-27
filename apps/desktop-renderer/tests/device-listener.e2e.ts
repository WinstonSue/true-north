/** Real TLS and Gateway transport over an isolated Desktop profile. */
import { createHash, X509Certificate } from 'node:crypto'
import { TLSSocket } from 'node:tls'
import { request } from 'node:https'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer, get } from 'node:http'
import { launchDesktopSession, waitForDesktopWorkspace } from './desktop-session.ts'
import { loopbackPort, manageDevices, startDeviceListener } from './device-listener.ts'
import { dirname, join } from 'node:path'
import { _electron, chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { REPO_ROOT } from './support.ts'

it('admits a device once and closes the authenticated Gateway socket at revocation', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const { ctx } = scaffold
  const { auth, sessions, origin, disconnect, resume } = await startDeviceListener(ctx)
  const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] })
  onTestFinished(() => browser.close())
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' })
  const page = await context.newPage()
  const sockets: import('playwright').WebSocket[] = []
  page.on('websocket', (ws) => { if (ws.url().endsWith('/api/remote.mux')) sockets.push(ws) })
  const invitation = auth.invite(origin)
  expect((await page.request.get(origin)).status()).toBe(401)
  expect((await page.request.get(origin + '/plugins/test/client.js')).status()).toBe(401)
  await page.goto(invitation.url)
  await expect.poll(async () => (await page.request.get(origin + '/auth/session')).status()).toBe(204)
  expect((await page.request.post(origin + '/auth/exchange', {
    headers: { origin, 'content-type': 'text/plain' }, data: new URL(invitation.url).hash.slice(1),
  })).status()).toBe(401)
  expect((await page.request.get(origin + '/index.html')).status()).toBe(404)
  expect((await page.request.get(origin + '/connect')).status()).toBe(404)
  expect((await page.request.get(ctx.webServer.getOrigin())).status()).toBe(401)
  const file = join(scaffold.workspaceCwd, 'browser.txt')
  await writeFile(file, 'Remote workspace preview')
  const media = await page.request.get(origin + '/api/file?path=' + encodeURIComponent(file))
  expect(await media.text()).toBe('Remote workspace preview')
  expect(media.headers()['cache-control']).toContain('no-store')
  expect(media.headers()['content-security-policy']).toContain('sandbox')
  expect((await page.request.post(origin + '/api/present.open', { headers: { origin } })).status()).toBe(403)
  const [device] = await auth.devices()
  if (!device) throw new Error('Missing authorized browser')
  const principal = { kind: 'remote-device', deviceId: device.id } as const
  for (const action of ['credentials/set', 'trueNorthNotifications/phoneSettings', 'pluginManager/installBundle'] as const) {
    expect(ctx.remoteAccess.decide({ principal, action, resources: [{ kind: 'global' }] }).kind).toBe('deny')
  }
  await page.getByRole('button', { name: /^Notifications/ }).click({ timeout: 10000 })
  await ctx.trueNorthNotifications.upsert({
    source: 'listener-test', dedupeKey: 'remote', title: 'Remote device notice', body: 'Source is the Host', target: null,
  })
  const row = page.getByRole('article').filter({ hasText: 'Remote device notice' })
  await row.getByRole('button', { name: 'Mark read', exact: true }).click({ timeout: 5000 })
  await expect.poll(() => row.getAttribute('data-unread')).toBeNull()
  expect((await page.request.post(origin + '/api/remote-access', {
    headers: { origin }, data: { action: 'status' },
  })).status()).toBe(403)
  await page.getByRole('button', { name: 'Settings', exact: true }).click({ timeout: 5000 })
  await page.getByRole('button', { name: 'Remote access', exact: true }).click({ timeout: 5000 })
  await page.getByRole('button', { name: 'Sign out of this browser' }).waitFor({ timeout: 5000 })
  expect(await page.getByText('Calendar and notifications', { exact: true }).count()).toBe(0)
  const worker = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)
  expect(worker).toBe(origin + '/device-worker.js')
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  const debuggerSession = await context.newCDPSession(page)
  await debuggerSession.send('Page.enable')
  const install = await debuggerSession.send('Page.getInstallabilityErrors')
  expect(install.installabilityErrors).toEqual([])
  await debuggerSession.detach()
  const second = await page.context().newPage()
  await second.goto(origin)
  await second.getByRole('button', { name: /^Notifications/ }).click({ timeout: 10000 })
  await second.getByRole('article').filter({ hasText: 'Remote device notice' }).waitFor({ timeout: 5000 })
  await second.route('**/auth/session', async (route) => {
    await route.fulfill({ status: 204, headers: { 'X-TN-Revision': 'new-release' } })
  })
  await second.evaluate(() => window.dispatchEvent(new Event('online')))
  await second.getByText(/The host was updated/).waitFor({ timeout: 5000 })
  expect(await second.getByText('Remote device notice').count()).toBe(1)
  await second.unroute('**/auth/session')
  const keys = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname)
    }
    return urls
  })
  expect(keys).toContain('/offline.html')
  expect(keys.some(path => path.startsWith('/assets/'))).toBe(true)
  expect(keys.every(path => path === '/offline.html' || path.startsWith('/assets/'))).toBe(true)
  expect(sockets.some(ws => !ws.isClosed())).toBe(true)
  const revision = await page.locator('meta[name=tn-device]').getAttribute('content')
  if (!revision) throw new Error('Missing renderer revision')
  await page.route('**/auth/session', async (route) => {
    await route.fulfill({ status: 204, headers: { 'X-TN-Revision': revision } })
  })
  const verified = page.waitForResponse(response => response.url() === origin + '/auth/session')
  await disconnect()
  await expect.poll(() => sockets.every(ws => ws.isClosed())).toBe(true)
  await verified
  await page.getByText(/Disconnected from the host/).waitFor({ timeout: 5000 })
  await page.unroute('**/auth/session')
  await second.reload()
  await second.getByText(/Host unavailable/).waitFor({ timeout: 5000 })
  expect(await second.getByText('Remote device notice').count()).toBe(0)
  await resume()
  await second.getByRole('link', { name: 'Retry' }).click()
  await second.getByRole('button', { name: /^Notifications/ }).click({ timeout: 10000 })
  await second.close()
  await expect.poll(() => sessions.status(device.id).online).toBe(true)
  await expect.poll(() => sockets.some(ws => !ws.isClosed()), { timeout: 10000 }).toBe(true)
  await page.getByText(/Disconnected from the host/).waitFor({ state: 'hidden', timeout: 5000 })
  await sessions.revoke(device.id)
  await expect.poll(() => sockets.every(ws => ws.isClosed())).toBe(true)
  await page.getByText(/Open a new link from Settings/).waitFor({ timeout: 5000 })
  expect(await row.count()).toBe(0)
  expect((await page.request.get(origin + '/auth/session')).status()).toBe(401)
})

async function isolatedDesktop(existing?: string) {
  const executablePath = process.env.DSH_TEST_PACKAGED_APP
  if (!executablePath) {
    const fixture = await launchDesktopSession([join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml')], {})
    onTestFinished(() => fixture.close())
    return fixture
  }
  const world = existing ?? await mkdtemp(join(tmpdir(), 'true-north-packaged-'))
  if (!existing) onTestFinished(() => rm(world, { recursive: true, force: true }))
  const platformEnv: Record<string, string> = {}
  if (process.platform === 'win32') {
    for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']) {
      const value = process.env[key]
      if (value) platformEnv[key] = value
    }
    platformEnv.USERPROFILE = world
    platformEnv.TEMP = platformEnv.TMP = join(world, 'Temp')
    platformEnv.APPDATA = join(world, 'AppData', 'Roaming')
    platformEnv.LOCALAPPDATA = join(world, 'AppData', 'Local')
    for (const path of [platformEnv.TEMP, platformEnv.APPDATA, platformEnv.LOCALAPPDATA])
      await mkdir(path, { recursive: true })
  }
  const application = await _electron.launch({
    executablePath, cwd: world, timeout: 45000,
    env: {
      ...platformEnv, PATH: process.env.PATH ?? '', HOME: world, DSH_HOME: join(world, 'harness'),
      DSH_DESKTOP_USER_DATA_DIR: join(world, 'user-data'), DSH_AGENTS_HOME: join(world, 'agents'),
      DSH_TELEMETRY_DISABLED: '1',
    },
  })
  let stopped = false
  const stop = async () => {
    if (!stopped) await application.close()
    stopped = true
  }
  onTestFinished(stop)
  return { application, page: await waitForDesktopWorkspace(application), stop, world }
}

it.runIf(process.platform === 'darwin' || process.platform === 'win32')('keeps the device listener after closing the desktop window and stops it on quit', async () => {
  const fixture = await isolatedDesktop()
  const { port } = await loopbackPort()
  const domain = 'test.example.ts.net'
  const probe = () => new Promise<number>((resolve, reject) => {
    get({ host: '127.0.0.1', port, path: '/pair', headers: { host: domain }, agent: false }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    }).once('error', reject)
  })
  const { page } = fixture
  page.setDefaultTimeout(15000)
  await page.getByRole('button', { name: /^(Settings|设置)$/ }).click()
  const settings = page.getByRole('dialog', { name: /^(Settings|设置)$/ })
  await settings.getByRole('button', { name: /^(Remote access|远程访问)$/ }).click()
  await settings.locator('select').filter({ has: page.locator('option[value="tailscale-serve"]') }).selectOption('tailscale-serve')
  await settings.locator('input[name="domain"]').fill(domain)
  await settings.locator('input[name="port"]').fill(String(port))
  await settings.getByRole('button', { name: /^(Enable access|启用访问)$/ }).click()
  const invite = settings.getByRole('button', { name: /^(Copy one-time link|复制一次性链接)$/ })
  await invite.waitFor()
  // Never write a test credential to the system clipboard.
  await page.evaluate((host) => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text: string) {
        const url = new URL(text)
        document.body.dataset.copiedInvitation = String(url.origin === 'https://' + host && url.pathname === '/pair' && url.hash.length === 44)
      },
    } })
  }, domain)
  await invite.click()
  await expect.poll(() => page.locator('body').getAttribute('data-copied-invitation')).toBe('true')
  const cancel = settings.getByRole('button', { name: /^(Invalidate link|作废链接)$/ })
  await cancel.click()
  await cancel.waitFor({ state: 'hidden' })
  expect(await probe()).toBe(200)
  const window = await fixture.application.browserWindow(fixture.page)
  await window.evaluate((win: { close(): void }) => { win.close() })
  if (process.platform === 'win32') {
    await expect.poll(() => fixture.application.evaluate(({ webContents }) => {
      const notice = webContents.getAllWebContents().find(view => view.getURL() === 'dsh-app://shell/update-dialog.html')
      return notice?.executeJavaScript(`(() => {
        const buttons = document.querySelectorAll('#actions button')
        if (buttons.length !== 1 || !/^(Confirm|确认)$/.test(buttons[0].textContent)) return false
        setTimeout(() => buttons[0].click(), 0)
        return true
      })()`)
    }), { timeout: 10000 }).toBe(true)
  }
  await expect.poll(() => window.evaluate((win: { isVisible(): boolean }) => win.isVisible())).toBe(false)
  expect(await probe()).toBe(200)
  await fixture.stop()
  await expect(probe()).rejects.toMatchObject({ code: 'ECONNREFUSED' })
})

it.runIf(Boolean(process.env.DSH_TEST_PACKAGED_APP) && process.env.DSH_TEST_PRIVATE_NETWORK === '1')(
  'validates the packaged issuer and browser sessions on both private adapters', async () => {
    const desktop = await isolatedDesktop()
    if (!('world' in desktop)) throw new Error('An isolated packaged profile is required')
    let page = desktop.page
    const manage = (command: object) => manageDevices(page, command)
    const status = await manage({ action: 'status' })
    expect(status.endpoints).toHaveLength(0)
    const interfaces: { tailscale: boolean; address: string }[] = status.interfaces
    const { port } = await loopbackPort()
    for (const tailscale of [false, true]) {
      const address = interfaces.find(row => row.tailscale === tailscale)?.address
      if (!address) throw new Error('Missing private adapter')
      const origin = 'https://' + address + ':' + String(port)
      const result = await manage({ action: 'enable', endpoint: { kind: 'local', address, port } })
      expect(result.endpoints.every((row: { active: boolean }) => row.active)).toBe(true)
      const exported = await manage({ action: 'export' })
      if (!exported.exported) throw new Error('Certificate export failed')
      expect(dirname(exported.exported)).toBe(join(desktop.world, 'Downloads'))
      const ca = new X509Certificate(await readFile(exported.exported))
      expect(ca.fingerprint256).toBe(result.fingerprint)
      let spki = ''
      const access = (path: string, token = '', cookie = '') => new Promise<{ code: number; cookie: string }>((resolve, reject) => {
        const req = request(origin + path, {
          ca: ca.toString(), agent: false, method: token ? 'POST' : 'GET',
          headers: token ? { origin, 'content-type': 'text/plain', 'content-length': String(token.length) } : { cookie },
        }, (res) => {
          if (res.socket instanceof TLSSocket) {
            const key = res.socket.getPeerX509Certificate()?.publicKey
            if (key) spki = createHash('sha256').update(key.export({ format: 'der', type: 'spki' })).digest('base64')
          }
          res.resume()
          resolve({ code: res.statusCode ?? 0, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] ?? '' })
        })
        req.once('error', reject)
        req.end(token)
      })
      expect((await access('/')).code).toBe(401)
      const { invitation } = await manage({ action: 'invite', origin })
      if (!invitation) throw new Error('No invitation')
      const credential = await access('/auth/exchange', new URL(invitation.url).hash.slice(1))
      expect(credential.code).toBe(204)
      expect((await access('/auth/session', '', credential.cookie)).code).toBe(204)
      const [device] = (await manage({ action: 'status' })).devices
      if (!device) throw new Error('No enrolled device')
      expect((await manage({ action: 'rename', id: device.id, name: 'Test browser' })).devices[0]?.name).toBe('Test browser')
      if (tailscale) {
        const pending = (await manage({ action: 'invite', origin })).invitation
        if (!pending) throw new Error('No pending invitation')
        await desktop.stop()
        await expect(access('/auth/session', '', credential.cookie)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
        page = (await isolatedDesktop(desktop.world)).page
        const restored = await manage({ action: 'status' })
        expect(restored.endpoints).toMatchObject([{ active: true }, { active: true }])
        expect(restored.devices[0]?.name).toBe('Test browser')
        expect((await access('/auth/session', '', credential.cookie)).code).toBe(204)
        expect((await access('/auth/exchange', new URL(pending.url).hash.slice(1))).code).toBe(401)
      }
      await manage({ action: 'revoke', id: device.id })
      expect((await access('/auth/session', '', credential.cookie)).code).toBe(401)
      expect(spki).toBeTruthy()
      const browser = await chromium.launch({ args: ['--ignore-certificate-errors-spki-list=' + spki] })
      try {
        const client = await browser.newPage({ locale: 'en-US' })
        client.setDefaultTimeout(15000)
        const link = (await manage({ action: 'invite', origin })).invitation
        if (!link) throw new Error('Missing browser invitation')
        await client.goto(link.url)
        await client.locator('[data-composer-input]').first().waitFor()
        expect((await manage({ action: 'status' })).devices).toHaveLength(1)
        await client.getByRole('button', { name: /^(Settings|设置)$/ }).click()
        const settings = client.getByRole('dialog', { name: /^(Settings|设置)$/ })
        await settings.getByRole('button', { name: /^(Remote access|远程访问)$/ }).click()
        await settings.getByRole('button', { name: /^(Sign out of this browser|退出此浏览器)$/ }).click()
        await expect.poll(async () => (await manage({ action: 'status' })).devices.length).toBe(0)
        await client.getByText(/Open a new link from Settings/).waitFor()
      } finally {
        await browser.close()
      }
    }
    expect((await manage({ action: 'stop' })).endpoints).toHaveLength(0)
  },
)

it.runIf(process.env.DSH_TEST_PWA)('launches the installed PWA with the existing browser grant', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const { auth, origin, spki } = await startDeviceListener(scaffold.ctx)
  const world = await mkdtemp(join(tmpdir(), 'true-north-install-'))
  onTestFinished(() => rm(world, { recursive: true, force: true }))
  const context = await chromium.launchPersistentContext(join(world, 'browser'), {
    ...(process.env.DSH_TEST_PWA_EXECUTABLE
      ? { executablePath: process.env.DSH_TEST_PWA_EXECUTABLE }
      : { channel: process.env.DSH_TEST_PWA === 'msedge' ? 'msedge' : 'chrome' }),
    env: { HOME: world, PATH: process.env.PATH ?? '', XDG_DATA_HOME: join(world, 'data') },
    args: ['--ignore-certificate-errors-spki-list=' + spki, '--window-size=1440,960'], locale: 'en-US', viewport: null, headless: true,
  })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  await page.goto(auth.invite(origin).url)
  await page.locator('[data-composer-input]').first().waitFor({ timeout: 15000 })
  const session = await context.newCDPSession(page)
  const manifestId = origin + '/'
  await session.send('PWA.install', { manifestId })
  try {
    await session.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' })
    await page.goto('about:blank')
    const result = await session.send('PWA.launch', { manifestId })
    expect(result.targetId).toBeTruthy()
    const standalone = async () => {
      for (const candidate of context.pages()) {
        if (candidate.url() === manifestId && await candidate.evaluate(() => matchMedia('(display-mode: standalone)').matches))
          return candidate
      }
      return undefined
    }
    await expect.poll(async () => Boolean(await standalone()), { timeout: 10000 }).toBe(true)
    const app = await standalone()
    if (!app) throw new Error('Missing app window')
    await app.locator('[data-composer-input]').first().waitFor({ timeout: 15000 })
    expect(await app.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true)
    expect(await auth.devices()).toHaveLength(1)
  } finally {
    await session.send('PWA.uninstall', { manifestId })
  }
})

async function choose(application: import('playwright').ElectronApplication, owner: import('playwright').Page, index: number) {
  await application.evaluate(({ Menu }, index) => {
    const popup = Object.getOwnPropertyDescriptor(Menu.prototype, 'popup')
    if (!popup) throw new Error('Missing popup')
    Menu.prototype.popup = function () {
      Object.defineProperty(Menu.prototype, 'popup', popup)
      const item = this.items[index]
      if (!item) throw new Error('Missing device action')
      const click = item.click as () => void
      click.call(item)
    }
  }, index)
  await owner.locator('[data-device-picker]').click({ timeout: 5000 })
}

it.runIf(process.platform === 'darwin')('opens an isolated website in a paired device window', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const { auth, origin } = await startDeviceListener(scaffold.ctx)
  const mp4 = await readFile(join(REPO_ROOT, 'apps/desktop/tests/fixtures/library-video/direct.mp4'))
  const server = createServer((request, response) => {
    if (request.url === '/video.mp4') {
      response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': mp4.length }).end(mp4)
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY' })
    response.end('<title>Independent preview</title><main><article><p>Visible article</p></article></main>'
      + '<video autoplay muted loop src="/video.mp4"></video>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => new Promise<void>(resolve => server.close(() => { resolve() })))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing preview server')
  const target = 'http://127.0.0.1:' + String(address.port) + '/'
  const { application, page } = await isolatedDesktop()
  await application.evaluate(({ app }, origin) => {
    app.on('certificate-error', (event, _contents, url, _error, _cert, callback) => {
      if (new URL(url).origin === origin) { event.preventDefault(); callback(true) }
      else callback(false)
    })
  }, origin)
  const prompt = application.waitForEvent('window')
  await choose(application, page, 2)
  const form = await prompt
  await form.locator('input').fill(auth.invite(origin).url)
  const remote = application.waitForEvent('window')
  await form.evaluate(() => { setTimeout(() => { document.querySelector('form')!.requestSubmit() }, 20) })
  const view = await remote
  await view.locator('[data-composer-input]').first().waitFor({ timeout: 20000 })
  expect(await view.evaluate(() => Object.keys(Reflect.get(window, 'dshDesktop')))).toEqual(['protocolVersion', 'browser', 'libraryVideo'])
  await view.locator('[data-sidebar-workbench-toggle]').click({ timeout: 5000 })
  await view.locator('[data-sidebar-right-guide-entry="browser"]').click({ timeout: 5000 })
  const bar = view.locator('[data-sidebar-browser-stage]').locator('xpath=../..').locator('input').first()
  await bar.fill(target, { timeout: 5000 })
  await bar.press('Enter')
  await expect.poll(() => application.evaluate(({ BrowserWindow, WebContentsView, session }, target) => {
    for (const window of BrowserWindow.getAllWindows()) {
      for (const child of window.contentView.children) {
        if (child instanceof WebContentsView && child.getVisible() && child.webContents.getURL() === target) {
          const guest = child.webContents
          if (guest.session === window.webContents.session || guest.session === session.fromPartition('persist:embedded-browser')) return 'shared'
          return guest.executeJavaScript("document.querySelector('video')?.paused === false ? document.body.innerText.trim() : 'waiting'")
        }
      }
    }
    return ''
  }, target), { timeout: 10000 }).toBe('Visible article')
  expect(await view.evaluate(async (target) => {
    const headers = { 'Content-Type': 'video/mp4', 'X-TN-Video': btoa(JSON.stringify({
      commandId: 'cf049f5e-efb5-4d93-9eb7-626983938120', review: { title: 'Corrupt video', folderId: null },
      byteLength: 8, durationMs: 1000, sourceUrl: target, capturedAt: new Date().toISOString(), sha256: '0'.repeat(64),
    })) }
    return (await fetch('/api/library-video', { method: 'POST', headers, body: '0000ftyp' })).status
  }, target)).toBe(400)
  const save = view.getByRole('button', { name: /^(Confirm and save|确认并保存)$/ })
  await view.getByRole('button', { name: /^(Capture to Library|采集到 Library)$/ }).click({ timeout: 5000 })
  await expect.poll(async () => view.locator('textarea[readonly]').first().inputValue({ timeout: 5000 })).toContain('Visible article')
  await save.click({ timeout: 5000 })
  await expect.poll(async () => (await scaffold.ctx.trueNorthLibrary.snapshot({ kind: 'document' })).items.map(item => item.url)).toContain(target)
  await view.getByRole('button', { name: /^(Capture video|采集视频)$/ }).click({ timeout: 5000 })
  await save.waitFor({ state: 'visible', timeout: 10000 })
  expect((await scaffold.ctx.trueNorthLibrary.snapshot({ kind: 'video' })).items).toHaveLength(0)
  await save.click({ timeout: 10000 })
  await expect.poll(async () => (await scaffold.ctx.trueNorthLibrary.snapshot({ kind: 'video' })).items[0]?.video,
    { timeout: 10000 }).toMatchObject({ byteLength: mp4.length, sha256: createHash('sha256').update(mp4).digest('hex') })
})

it.runIf(process.platform === 'darwin')('keeps a disconnected device selected until the user switches back', async () => {
  const { application, page } = await isolatedDesktop()
  expect(await application.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.items.some(item => /^(Device|设备) ·/u.test(item.label)))).toBe(false)
  const picker = page.locator('[data-device-picker]')
  await picker.waitFor({ timeout: 6000 })
  expect(await picker.innerText()).toMatch(/This computer|本机/u)
  await page.locator('[data-sidebar-toggle]').click()
  await expect.poll(() => picker.locator('span').isVisible()).toBe(false)
  expect(await picker.isVisible()).toBe(true)
  const prompt = application.waitForEvent('window')
  await choose(application, page, 2)
  const form = await prompt
  await form.locator('input').fill('https://127.0.0.1:1/pair#' + 'x'.repeat(43))
  const remote = application.waitForEvent('window')
  await form.evaluate(() => { setTimeout(() => { document.querySelector('form')!.requestSubmit() }, 20) })
  const view = await remote
  const win = await application.browserWindow(view)
  await expect.poll(() => win.evaluate((w: { getTitle(): string }) => w.getTitle())).toMatch(/Offline|离线/)
  const local = await application.browserWindow(page)
  expect(await local.evaluate((w: { isVisible(): boolean }) => w.isVisible())).toBe(false)
  const secondPrompt = application.waitForEvent('window')
  await choose(application, view, 3)
  const secondForm = await secondPrompt
  await secondForm.locator('input').fill('https://127.0.0.1:7/pair#' + 'y'.repeat(43))
  const secondRemote = application.waitForEvent('window')
  await secondForm.evaluate(() => { setTimeout(() => { document.querySelector('form')!.requestSubmit() }, 20) })
  const secondPage = await secondRemote
  const second = await application.browserWindow(secondPage)
  const visible = (w: { isVisible(): boolean }) => w.isVisible()
  await expect.poll(() => second.evaluate(visible)).toBe(true)
  expect(await win.evaluate(visible)).toBe(false)
  await choose(application, secondPage, 1)
  await expect.poll(() => win.evaluate(visible)).toBe(true)
  expect(await second.evaluate(visible)).toBe(false)
  await choose(application, view, 0)
  await expect.poll(() => local.evaluate((w: { isVisible(): boolean }) => w.isVisible())).toBe(true)
  expect(await win.evaluate((w: { isVisible(): boolean }) => w.isVisible())).toBe(false)
}, 90000)
