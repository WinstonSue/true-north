/**
 * Real-host iPhone-viewport Playwright E2E test for True North Mobile Companion (`apps/mobile/dist`).
 * Pairs with a real isolated True North desktop host (`launchWebScaffold` + `startDeviceListener`),
 * verifies live sync across Growth, Inbox, Expense, and Settings, and asserts zero PC UI leakage.
 */
import { createHash } from 'node:crypto'
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import QR from 'qrcode'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { issueLocalCertificate } from '@deepseek-ai/dsh-true-north-notifications/ios-tls'
import { launchWebScaffold } from '../../desktop-renderer/tests/scaffold.ts'
import { loopbackPort, startDeviceListener } from '../../desktop-renderer/tests/device-listener.ts'
import { REPO_ROOT } from '../../desktop-renderer/tests/support.ts'

const MOBILE_DIST = join(REPO_ROOT, 'apps/mobile/dist')

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.map': 'application/json',
}

/**
 * Serve the locally bundled `apps/mobile/dist` over HTTPS and tunnel `/auth/*`, `/api/*`,
 * and WebSocket upgrades to the real desktop host listener (emulating the Tauri iOS native bridge
 * inside headless Chromium Playwright).
 */
async function startMobileAppHarness(hostOrigin: string) {
  const hostUrl = new URL(hostOrigin)
  const { cert, key } = await issueLocalCertificate('127.0.0.1')
  const { port } = await loopbackPort()
  const mobileOrigin = `https://127.0.0.1:${String(port)}`

  const server = createHttpsServer({ cert, key }, (req, res) => {
    const rawUrl = req.url ?? '/'
    if (rawUrl.startsWith('/auth/') || rawUrl.startsWith('/api/')) {
      const proxyHeaders = { ...req.headers, host: hostUrl.host, origin: hostOrigin }
      const upstream = httpsRequest(
        {
          hostname: hostUrl.hostname,
          port: Number(hostUrl.port || 443),
          path: rawUrl,
          method: req.method ?? 'GET',
          headers: proxyHeaders,
          rejectUnauthorized: false,
        },
        (upRes) => {
          res.writeHead(upRes.statusCode ?? 502, upRes.headers)
          upRes.pipe(res)
        },
      )
      upstream.on('error', (error) => {
        res.writeHead(502, { 'content-type': 'text/plain' })
        res.end(error.message)
      })
      req.pipe(upstream)
      return
    }

    const cleanPath = rawUrl.split('?')[0] || '/'
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/u, '')
    const abs = resolve(MOBILE_DIST, rel)
    if (!abs.startsWith(MOBILE_DIST)) {
      res.writeHead(403)
      res.end()
      return
    }
    void readFile(abs)
      .then((buf) => {
        res.writeHead(200, { 'content-type': MIME_BY_EXT[extname(abs)] ?? 'application/octet-stream' })
        res.end(buf)
      })
      .catch(() => readFile(join(MOBILE_DIST, 'index.html')).then((buf) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(buf)
      }))
      .catch(() => {
        res.writeHead(404)
        res.end()
      })
  })

  server.on('upgrade', (req, clientSocket, head) => {
    const rawUrl = req.url ?? '/'
    const upstream = tlsConnect({
      host: hostUrl.hostname,
      port: Number(hostUrl.port || 443),
      rejectUnauthorized: false,
    })
    upstream.on('secureConnect', () => {
      const headerLines: string[] = [`GET ${rawUrl} HTTP/1.1`, `Host: ${hostUrl.host}`, `Origin: ${hostOrigin}`]
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i]
        const val = req.rawHeaders[i + 1]
        if (!name || val === undefined) continue
        const lower = name.toLowerCase()
        if (lower === 'host' || lower === 'origin') continue
        headerLines.push(`${name}: ${val}`)
      }
      upstream.write(`${headerLines.join('\r\n')}\r\n\r\n`)
      if (head.length > 0) upstream.write(head)
      clientSocket.pipe(upstream)
      upstream.pipe(clientSocket)
    })
    upstream.on('error', () => { clientSocket.destroy() })
    clientSocket.on('error', () => { upstream.destroy() })
  })

  await new Promise<void>((resolveListen) => {
    server.listen(port, '127.0.0.1', resolveListen)
  })
  return {
    origin: mobileOrigin,
    close: () => new Promise<void>((resolveClose) => { server.close(() => { resolveClose() }) }),
  }
}

it.each(['iPhone', 'Android'])('pairs %s with a desktop host and syncs Growth, Inbox, Expense, and Settings', async (platform) => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const { ctx } = scaffold
  const listener = await startDeviceListener(ctx, MOBILE_DIST)
  const harness = await startMobileAppHarness(listener.origin)
  onTestFinished(() => harness.close())

  const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] })
  onTestFinished(() => browser.close())
  const web = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 360, height: 760 } })
  const phone = await web.newPage()
  expect((await phone.goto(listener.origin + '/m'))?.status()).toBe(401)
  await phone.getByText('Open a new link', { exact: false }).waitFor({ timeout: 5000 })
  const link = listener.auth.invite(listener.origin).url.replace('/pair#', '/pair?next=/m/#')
  await phone.goto(link)
  await phone.locator('nav.tnm-tabbar').getByRole('button', { name: 'Settings' }).click({ timeout: 15000 })
  expect(phone.url()).toBe(listener.origin + '/m/')
  await phone.getByText('Open desktop site').waitFor({ timeout: 5000 })
  expect(await phone.evaluate(() => localStorage.getItem('true-north.mobile.hosts.v1'))).toBeNull()
  expect(await phone.evaluate(async () => (await navigator.serviceWorker.ready).scope)).toBe(listener.origin + '/m/')
  const screenshotDir = process.env.MOBILE_E2E_SCREENSHOT_DIR
  if (screenshotDir) await phone.screenshot({ path: join(screenshotDir, 'web-settings.png') })
  await web.setOffline(true)
  await phone.reload()
  await phone.getByRole('link', { name: 'Retry' }).waitFor({ timeout: 5000 })
  await web.setOffline(false)
  await phone.getByRole('link', { name: 'Retry' }).click()
  await phone.locator('nav.tnm-tabbar').waitFor({ timeout: 10000 })
  await phone.evaluate(async () => { await fetch('/auth/logout', { method: 'POST' }) })
  await phone.evaluate(() => window.dispatchEvent(new Event('online')))
  await phone.getByText('Open a new link', { exact: false }).waitFor({ timeout: 5000 })
  expect(phone.url()).toBe(listener.origin + '/m/')
  await web.close()
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: 'en-US',
    ...(platform === 'Android' ? { userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile' } : {}),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  if (platform === 'Android') {
    // Exercise the missing platform APIs on Android 10's WebView 91.
    await context.addInitScript(() => {
      Reflect.deleteProperty(URL, 'canParse')
      window.URL = class extends URL {
        override get hostname() {
          return this.protocol === 'dsh-resource:' ? '' : super.hostname
        }
      }
      Reflect.deleteProperty(AbortSignal, 'any')
      Reflect.deleteProperty(AbortSignal.prototype, 'throwIfAborted')
      Reflect.deleteProperty(Promise, 'withResolvers')
      Reflect.deleteProperty(Object, 'hasOwn')
      Reflect.deleteProperty(Array.prototype, 'at')
    })
  }
  const page = await context.newPage()
  const pageErrors: string[] = []
  page.on('pageerror', (err) => { pageErrors.push(err.message) })

  await page.goto(harness.origin)

  const shotDir = process.env.MOBILE_E2E_SCREENSHOT_DIR
  const snap = async (name: string): Promise<void> => {
    if (shotDir) await page.screenshot({ path: join(shotDir, `${platform}-${name}.png`), animations: 'disabled' })
  }

  // 1. Pair using a real one-time token generated by the Desktop Host, formatted as `truenorth-pair://v1`
  await page.getByText('Pair with your desktop').waitFor({ timeout: 15_000 })
  await snap('mobile-pairing-light')
  const invitation = listener.auth.invite(listener.origin)
  const token = new URL(invitation.url).hash.slice(1)
  const pairUri = `truenorth-pair://v1?origin=${encodeURIComponent(harness.origin)}&token=${encodeURIComponent(token)}`

  // A small desktop QR in a full-resolution phone photo loses modules when the entire image is reduced.
  const pinnedUri = 'truenorth-pair://v1?origin=https%3A%2F%2F192.168.20.200%3A8743&token='
    + createHash('sha256').update('test2').digest('base64url') + '&fp=' + '0123456789abcdef'.repeat(4)
  const photo = await page.evaluate(async (url) => {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 3024
    canvas.height = 4032
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ddd'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.translate(1450, 1900)
    ctx.rotate(0.06)
    ctx.drawImage(image, -120, -120)
    return canvas.toDataURL('image/jpeg', 0.88).split(',')[1]!
  }, await QR.toDataURL(pinnedUri, { width: 240 }))
  const camera = page.locator('input[type=file][capture=environment]')
  await camera.setInputFiles({ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') })
  await page.getByText(/Could not read this photo/u).waitFor()
  await camera.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: await QR.toBuffer('unrelated') })
  await page.getByText(/Use the QR code under Remote access/u).waitFor()
  await camera.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') })
  await page.getByRole('button', { name: 'Take a photo of the QR code' }).waitFor()
  expect(await page.getByLabel('Pairing code or invitation link').inputValue() === pinnedUri).toBe(true)
  await camera.setInputFiles({ name: 'pair.png', mimeType: 'image/png', buffer: await QR.toBuffer(pairUri, { width: 240 }) })
  await page.getByRole('button', { name: 'Take a photo of the QR code' }).waitFor()
  expect(await page.getByLabel('Pairing code or invitation link').inputValue() === pairUri).toBe(true)
  await page.getByLabel(/Device label/u).fill('E2E Desktop Host')
  await page.getByRole('button', { name: 'Pair device' }).click()

  // 2. Verify 5-tab mobile shell boots cleanly on Home in exact order: Home · Modules · Sessions · Notifications · Settings
  const tabbar = page.locator('nav.tnm-tabbar')
  await tabbar.getByRole('button', { name: 'Home', exact: true }).waitFor({ timeout: 15_000 })
  await tabbar.getByRole('button', { name: 'Modules', exact: true }).waitFor({ timeout: 5_000 })
  await tabbar.getByRole('button', { name: 'Sessions', exact: true }).waitFor({ timeout: 5_000 })
  await tabbar.getByRole('button', { name: 'Notifications', exact: true }).waitFor({ timeout: 5_000 })
  await tabbar.getByRole('button', { name: 'Settings', exact: true }).waitFor({ timeout: 5_000 })
  const tabOrder = await tabbar.locator('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
  expect(tabOrder).toEqual(['Home', 'Modules', 'Sessions', 'Notifications', 'Settings'])

  const checkNavigation = async (width: number, height: number) => {
    await page.setViewportSize({ width, height })
    const rail = platform === 'Android' && width >= 540
    const rect = await tabbar.evaluate(node => node.getBoundingClientRect().toJSON())
    expect(rect.left).toBe(0)
    expect(rect.bottom).toBe(height)
    if (rail) {
      expect(rect.top).toBe(0)
      expect(rect.width).toBeLessThan(width / 4)
      const content = page.locator('.tnm-shell[data-platform] > :is(.tnm-main, .tnm-detail):visible')
      for (const pane of await content.all()) {
        expect(await pane.evaluate(node => node.getBoundingClientRect().left)).toBeGreaterThanOrEqual(rect.right)
      }
    } else {
      expect(rect.width).toBe(width)
      expect(rect.top).toBeGreaterThan(height / 2)
    }
    expect(await tabbar.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  }
  await checkNavigation(1024, 592)
  if (platform === 'Android') {
    await snap('tablet-home')
    for (const width of [539, 540, 560, 640]) await checkNavigation(width, 760)
    await snap('portrait-home')
    await page.getByText('Today’s todos', { exact: true }).click()
    await page.getByRole('heading', { name: 'Growth', exact: true }).waitFor()
    await checkNavigation(560, 372)
    await snap('window-detail')
    await checkNavigation(1024, 592)
    await tabbar.getByRole('button', { name: 'Sessions' }).click()
    await checkNavigation(1024, 592)
    await snap('tablet-sessions')
  }
  await checkNavigation(390, 844)

  // 3. Modules -> Growth: open Growth from Modules grid, create a real Todo and verify persistence in Desktop Host SQLite
  await tabbar.getByRole('button', { name: 'Modules', exact: true }).click()
  await page.getByRole('heading', { name: 'Modules', exact: true }).waitFor({ timeout: 5_000 })
  if (platform === 'Android') {
    await page.setViewportSize({ width: 1100, height: 760 })
    await page.getByText('Select a module to get started.').waitFor()
  }
  await snap('mobile-modules-light')
  await page.locator('button.tnm-hub-card').filter({ hasText: 'Growth' }).click()
  if (platform === 'Android') {
    const list = page.locator('.tnm-main')
    const detail = page.locator('.tnm-detail')
    for (const width of [840, 839, 540, 539, 390, 1100]) {
      await page.setViewportSize({ width, height: 760 })
      expect(await tabbar.isVisible()).toBe(width >= 540)
      expect(await list.isVisible()).toBe(width >= 840)
      expect(await detail.isVisible()).toBe(true)
      expect(await detail.evaluate(node => node.getBoundingClientRect().right)).toBeLessThanOrEqual(width)
    }
    await snap('tablet-growth')
  }
  const days = page.locator('.tnm-days button')
  await days.first().waitFor({ timeout:10000 })
  expect(await days.count()).toBeGreaterThanOrEqual(28)
  const today = (await page.locator('.tnm-days [aria-current=date]').getAttribute('aria-label'))!
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0,10)
  if (!await page.getByLabel(tomorrow, { exact:true }).count()) await page.getByRole('button',{ name:'Next month' }).click()
  await page.getByLabel(tomorrow, { exact:true }).click()
  await page.getByRole('button',{ name:'Show week' }).click()
  expect(await days.count()).toBe(7)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  expect(await page.locator('.tnm-sheet input[type=date]').inputValue()).toBe(tomorrow)
  await page.locator('.tnm-sheet input[type="text"]').first().fill('Mobile E2E Todo')
  if (platform === 'Android') {
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.locator('.tnm-sheet input[type="text"]').first().inputValue()).toBe('Mobile E2E Todo')
  }
  await page.locator('.tnm-sheet').getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByText('Mobile E2E Todo').waitFor({ timeout: 10_000 })
  await snap('mobile-growth-light')
  const growthSnap = await ctx.trueNorthGrowth.snapshot()
  expect(growthSnap.todos.find(todo => todo.name === 'Mobile E2E Todo')?.planDate).toBe(tomorrow)
  await page.getByText('Mobile E2E Todo').click()
  await page.locator('.tnm-sheet input[type=date]').fill(today)
  await page.locator('.tnm-sheet').getByRole('button',{ name:'Save',exact:true }).click()
  await expect.poll(async () => (await ctx.trueNorthGrowth.snapshot()).todos.find(todo=>todo.name==='Mobile E2E Todo')?.planDate).toBe(today)
  await page.getByRole('button',{ name:'Schedule',exact:true }).click()
  await page.getByText('Mobile E2E Todo').waitFor()
  expect(await page.locator('.tnm-days [aria-pressed=true]').getAttribute('aria-label')).toBe(today)
  const addGrowth = async (trigger:string,name:string)=>{
    await page.getByRole('button',{ name:trigger,exact:true }).click({ timeout:5000 })
    await page.locator('.tnm-sheet input[type=text]').fill(name)
    await page.locator('.tnm-sheet').getByRole('button',{ name:'Create',exact:true }).click()
    await page.locator('.tnm-sheet').waitFor({ state:'hidden',timeout:5000 })
    await page.getByText(name,{ exact:false }).first().waitFor({ timeout:5000 })
  }
  await page.getByRole('button',{ name:'Goals',exact:true }).click()
  await addGrowth('Create','E2E Goal')
  await page.getByRole('button',{ name:'New task',exact:true }).click()
  await page.locator('.tnm-sheet input[type=text]').fill('E2E Task')
  await page.locator('.tnm-sheet').getByRole('button',{ name:'Create',exact:true }).click()
  await page.locator('.tnm-sheet').waitFor({ state:'hidden',timeout:5000 })
  await page.getByRole('button',{ name:'Tasks',exact:true }).click()
  await page.getByText('E2E Task',{ exact:true }).waitFor({ timeout:5000 })
  await addGrowth('New todo','E2E Linked')
  await addGrowth('Add child task','E2E Child')
  const linked=await ctx.trueNorthGrowth.snapshot()
  const task=linked.tasks.find(row=>row.name==='E2E Task')!
  expect(linked.tasks.find(row=>row.name==='E2E Child')?.parentId).toBe(task.id)
  expect(linked.todos.find(row=>row.name==='E2E Linked')?.source).toEqual({ kind:'task',id:task.id })
  const weeklySheet = page.locator('.tnm-sheet')
  const weeklyAction = async (name: string) => {
    await weeklySheet.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
    await weeklySheet.waitFor({ state: 'hidden', timeout: 5000 })
  }
  await page.getByRole('button', { name: 'Habits', exact: true }).click({ timeout: 5000 })
  await page.getByRole('button', { name: 'Create', exact: true }).click({ timeout: 5000 })
  await weeklySheet.locator('input[type=text]').fill('E2E weekly walks')
  await weeklySheet.getByLabel('Repeat mode').selectOption('weeklyGoal')
  await weeklySheet.getByRole('combobox', { name: 'Days per week', exact: true }).selectOption('3')
  await weeklySheet.locator('input[type=date]').fill(today)
  await snap('weekly-create')
  await weeklyAction('Create')
  const weeklyCard = page.locator('.tnm-card').filter({ hasText: 'E2E weekly walks' }).filter({ has: page.getByRole('button', { name: 'Check in', exact: true }) }).first()
  const weeklyButton = async (name: string) => weeklyCard.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  await weeklyCard.getByText(/This week · 0\/3/).waitFor({ timeout: 5000 })
  await weeklyButton('Check in')
  await weeklyAction('Check in')
  await weeklyCard.getByText(/This week · 1\/3/).waitFor({ timeout: 5000 })
  await weeklyButton('Days per week')
  await weeklySheet.getByRole('combobox', { name: 'Days per week', exact: true }).selectOption('2')
  await weeklyAction('Save')
  await weeklyCard.getByText(/This week · 1\/2/).waitFor({ timeout: 5000 })
  await snap('weekly-progress')
  await page.getByRole('button', { name: 'Todos', exact: true }).click({ timeout: 5000 })
  await snap('weekly-agenda')
  await weeklyButton('Check in')
  await weeklyAction('Undo check-in')
  await weeklyCard.getByText(/This week · 0\/2/).waitFor({ timeout: 5000 })
  const weeklyRecord = (await ctx.trueNorthGrowth.snapshot()).habits.find(item => item.name === 'E2E weekly walks')!
  expect(weeklyRecord.schedule.rule).toMatchObject({ repeatMode: 'weeklyGoal', repeatConfig: { days: 2 } })
  expect(weeklyRecord.cycleTodoId).toBeNull()
  expect(weeklyRecord.completedCount).toBe(0)
  if (platform === 'Android') {
    expect(await page.evaluate(() => window.dispatchEvent(new Event('tnm-back', { cancelable: true })))).toBe(false)
    await page.locator('nav.tnm-tabbar').waitFor()
    expect(await page.evaluate(() => window.dispatchEvent(new Event('tnm-back', { cancelable: true })))).toBe(true)
  } else {
    await page.getByRole('button', { name: 'Back', exact: true }).click()
  }

  // 4. Notifications: push a real notification on the Desktop Host, observe live in Mobile Notifications, and mark read
  await ctx.trueNorthNotifications.upsert({
    source: 'mobile-e2e',
    dedupeKey: 'hello-mobile',
    title: 'Desktop push to iPhone',
    body: 'Live synced from host',
    target: null,
  })
  await tabbar.getByRole('button', { name: 'Notifications', exact: true }).click()
  if (platform === 'Android') await checkNavigation(1024, 592)
  const notifCard = page.locator('.tnm-card').filter({ hasText: 'Desktop push to iPhone' })
  await notifCard.waitFor({ timeout: 10_000 })
  await notifCard.getByRole('button', { name: 'Mark read', exact: true }).click()
  await expect.poll(async () => {
    const inbox = await ctx.trueNorthNotifications.snapshot()
    return inbox.items.find(item => item.title === 'Desktop push to iPhone')?.readAt !== null
  }, { timeout: 10_000 }).toBe(true)

  // 5. Modules -> Assets: record a real expense transaction and verify in Desktop Host SQLite
  await tabbar.getByRole('button', { name: 'Modules', exact: true }).click()
  await page.getByRole('heading', { name: 'Modules', exact: true }).waitFor({ timeout: 5_000 })
  await page.locator('button.tnm-hub-card').filter({ hasText: 'Assets' }).click()
  await page.getByRole('button', { name: 'Record entry', exact: true }).click()
  await page.locator('.tnm-sheet input[type="number"]').fill('42.5')
  await page.locator('.tnm-sheet input[type="text"]').nth(2).fill('Mobile Coffee')
  await page.locator('.tnm-sheet').getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Mobile Coffee').waitFor({ timeout: 10_000 })
  await snap('mobile-expense-light')
  const expSnap = await ctx.trueNorthExpense.snapshot({})
  expect(expSnap.transactions.some(tx => tx.description === 'Mobile Coffee' && tx.amount === 42.5)).toBe(true)
  await page.setViewportSize({ width:390,height:844 })
  const press=async(name:string)=>page.getByRole('button',{ name,exact:true }).click({ timeout:5000 })
  const sheet=page.locator('.tnm-sheet')
  const submit=async(name='Save')=>{
    await sheet.getByRole('button',{ name,exact:true }).click({ timeout:5000 })
    await sheet.waitFor({ state:'hidden',timeout:5000 })
  }
  const enter=async(label:string)=>page.locator('button.tnm-hub-card').filter({ has:page.getByText(label,{ exact:true }) }).click({ timeout:5000 })
  await press('Budgets')
  await press('Create · Budgets')
  await sheet.getByLabel('Category').fill('E2E Food')
  await sheet.getByLabel('Amount').fill('100')
  await submit()
  expect((await ctx.trueNorthExpense.snapshot({})).budgets.some(row=>row.category==='E2E Food'&&row.amount===100)).toBe(true)
  await press('Back')
  await enter('Inventory')
  await press('Locations')
  for(const name of ['E2E Home','E2E Study','E2E Drawer']){
    await press('Create · Location')
    await sheet.locator('input').fill(name)
    if(name!=='E2E Home')await sheet.locator('select').selectOption({ label:name==='E2E Study'?'E2E Home':'E2E Home / E2E Study' })
    await submit()
    await page.getByText(name,{ exact:false }).first().waitFor({ timeout:5000 })
  }
  await page.getByText('E2E Home / E2E Study / E2E Drawer',{ exact:true }).waitFor({ timeout:5000 })
  expect((await ctx.trueNorthInventory.snapshot()).locations.filter(row=>row.name.startsWith('E2E '))).toHaveLength(3)
  await press('Back')
  await enter('Accounts')
  await press('Add account')
  await sheet.locator('input').nth(0).fill('E2E Platform')
  await sheet.locator('input').nth(1).fill('e2e@example.org')
  await sheet.locator('textarea').fill('Fixture hint')
  await sheet.getByLabel('Tags (comma-separated)').fill('demo,tablet')
  await submit()
  const account=(await ctx.trueNorthAccounts.list({ keyword:'E2E Platform' })).list[0]!
  expect(account).not.toHaveProperty('passwordHint')
  expect((await ctx.trueNorthAccounts.detail(account.id)).passwordHint).toBe('Fixture hint')
  await page.getByText('E2E Platform').click({ timeout:5000 })
  await press('Edit')
  await press('Clear recovery hint')
  await sheet.locator('input[type=checkbox]').check()
  await submit()
  expect((await ctx.trueNorthAccounts.detail(account.id)).passwordHint).toBeUndefined()
  await press('Back')
  await enter('Library')
  await press('New folder')
  await sheet.locator('input').fill('E2E Folder')
  await submit()
  expect((await ctx.trueNorthLibrary.snapshot({})).folders.some(row=>row.name==='E2E Folder')).toBe(true)
  await press('Capture on desktop')
  await sheet.locator('input[type=url]').fill('https://example.org/story')
  await press('Start capture')
  await sheet.getByText(/Update the desktop app/).waitFor({ timeout: 5000 })
  const version = '261f89a7-95d2-42e3-b37a-654b27b67075'
  const requests: object[] = []
  await page.route('**/api/library-capture', async (route) => {
    const input = route.request().postDataJSON() as { action: string }
    requests.push(input)
    await route.fulfill({ json: input.action === 'start'
      ? { state: 'review', version, title: 'Browser fixture', body: 'Review this article' }
      : { state: 'saved' } })
  })
  await press('Start capture')
  await sheet.getByText('Review this article').waitFor({ timeout: 5000 })
  expect(requests).toHaveLength(1)
  await sheet.getByLabel('Title').fill('Reviewed title')
  await sheet.locator('select').selectOption({ label: 'E2E Folder' })
  await submit()
  const folderId = (await ctx.trueNorthLibrary.snapshot({})).folders.find(row => row.name === 'E2E Folder')!.id
  expect(requests).toEqual([
    { action: 'start', mode: 'article', url: 'https://example.org/story', id: expect.any(String) },
    { action: 'save', version, title: 'Reviewed title', folderId, id: (requests[0] as { id: string }).id },
  ])
  await page.unroute('**/api/library-capture')
  await press('Back')
  await enter('Travel')
  await press('New trip')
  for(const [index,value] of ['E2E Trip','City A','City B',today,tomorrow].entries())await sheet.locator('input').nth(index).fill(value)
  await submit('Create')
  await page.getByText('E2E Trip').click({ timeout:5000 })
  await press('+ Activity')
  await sheet.locator('input').first().fill('E2E Walk')
  await submit()
  expect((await ctx.trueNorthTravel.snapshot()).trips.some(trip=>trip.activities.some(row=>row.title==='E2E Walk'))).toBe(true)
  await press('Back')
  await press('Back')
  await enter('Automation')
  await press('Rules')
  await press('New rule')
  for(const [index,value] of ['E2E Rule','e2e','demo','personal'].entries())await sheet.locator('input').nth(index).fill(value)
  await sheet.locator('textarea').fill('Fixture only')
  await submit()
  expect((await ctx.trueNorthAutomation.snapshot()).rules.some(row=>row.title==='E2E Rule'&&!row.enabled)).toBe(true)
  await press('Back')

  // 5b. Verify Home aggregates the created Todo and Monthly Spend in live stats + high-priority feed
  await tabbar.getByRole('button', { name: 'Home', exact: true }).click()
  await page.getByText('Mobile E2E Todo').waitFor({ timeout: 10_000 })
  await page.getByText('¥42.5').waitFor({ timeout: 10_000 })
  await snap('mobile-home-light')

  // 6. Settings: verify companion-only diagnostics, zero host admin UI, and theme/language switch
  await tabbar.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByText('Companion device only').waitFor({ timeout: 5_000 })
  await page.getByText('E2E Desktop Host').waitFor({ timeout: 5_000 })
  expect(await page.getByText('Remote access', { exact: true }).count()).toBe(0)
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  await page.getByRole('button', { name: '中文', exact: true }).click()
  await page.getByText('仅作为子设备运行').waitFor({ timeout: 5_000 })
  const zhTabOrder = await tabbar.locator('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
  expect(zhTabOrder).toEqual(['首页', '功能', '会话', '通知', '设置'])
  if (platform === 'Android') await checkNavigation(1024, 592)
  await snap('mobile-settings-dark-zh')
  await tabbar.getByRole('button', { name: '首页', exact: true }).click()
  await page.getByText('数据概览').waitFor({ timeout: 5_000 })
  await snap('mobile-home-dark-zh')
  await tabbar.getByRole('button', { name: '功能', exact: true }).click()
  await page.getByRole('heading', { name: '功能', exact: true }).waitFor({ timeout: 5_000 })
  await snap('mobile-modules-dark-zh')

  expect(pageErrors).toEqual([])
})
