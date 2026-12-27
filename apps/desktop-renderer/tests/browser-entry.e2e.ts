/** Two independent browser sessions share a single Host inbox without Electron. */
import { randomUUID } from 'node:crypto'
import { desktopRemote } from './desktop-session.ts'
import { loopbackPort, manageDevices, startDeviceListener } from './device-listener.ts'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import { launchWebScaffold } from './scaffold.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'

it('loads the browser entry after authentication and follows the same Host in two browsers', async () => {
  const scaffold = await launchWebScaffold({
    browserEntry: true,
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const pages = await Promise.all([newEnglishPage(browser), newEnglishPage(browser)])
  const origin = new URL(scaffold.authenticatedUrl).origin
  for (const page of pages) {
    expect((await page.request.get(origin)).status()).toBe(401)
    expect((await page.request.get(origin + '/browser.html')).status()).toBe(401)
    await page.goto(scaffold.authenticatedUrl)
    expect(page.url()).toBe(origin + '/')
    expect(await page.locator('link[rel=manifest]').getAttribute('href')).toBe('./manifest.webmanifest')
    expect(await page.evaluate(() => 'dshDesktopBoot' in window)).toBe(false)
    await page.getByRole('button', { name: /^Notifications/ }).click({ timeout: 12000 })
  }
  const manage = (command: object) => manageDevices(pages[0], command)
  expect(await manage({ action: 'status' })).toMatchObject({ endpoints: [], devices: [] })
  const endpoint = { kind: 'tailscale-serve', domain: 'test.example.ts.net', port: (await loopbackPort()).port }
  const originUrl = 'https://' + endpoint.domain
  expect(await manage({ action: 'enable', endpoint })).toMatchObject({ endpoints: [{ active: true, origin: originUrl }] })
  const invitation = (await manage({ action: 'invite', origin: originUrl })).invitation
  if (!invitation) throw new Error('No invitation')
  expect(invitation.url.startsWith(originUrl + '/pair#')).toBe(true)
  await manage({ action: 'cancel', id: invitation.id })
  expect(await manage({ action: 'stop' })).toMatchObject({ endpoints: [] })
  await pages[0].getByRole('button', { name: 'Settings', exact: true }).click({ timeout: 5000 })
  await pages[0].getByRole('button', { name: 'Remote access', exact: true }).click({ timeout: 5000 })
  await pages[0].getByLabel('Connection method').selectOption('tailscale-serve', { timeout: 5000 })
  await pages[0].getByLabel('Domain name').fill(endpoint.domain)
  await pages[0].getByRole('spinbutton', { name: 'Port' }).fill(String(endpoint.port))
  await pages[0].getByRole('button', { name: 'Enable access', exact: true }).click()
  await pages[0].getByRole('button', { name: 'Copy one-time link' }).waitFor({ timeout: 5000 })
  await pages[0].getByRole('button', { name: 'Stop access and keep authorizations' }).click()
  await expect.poll(() => pages[0].getByText(originUrl).count()).toBe(0)
  await pages[0].keyboard.press('Escape')
  const manifest = await pages[0].request.get(origin + '/manifest.webmanifest')
  expect(manifest.headers()['content-type']).toContain('application/manifest+json')
  expect(await manifest.json()).toMatchObject({ start_url: './', display: 'standalone' })
  await scaffold.ctx.trueNorthNotifications.upsert({
    source: 'browser-test', dedupeKey: 'shared', title: 'Shared inbox message', body: 'Host update', target: null,
  })
  const message = (page: typeof pages[number]) => page.getByRole('article').filter({ hasText: 'Shared inbox message' })
  const rows = [message(pages[0]), message(pages[1])] as const
  for (const row of rows) {
    await row.waitFor({ timeout: 5000 })
    expect(await row.getAttribute('data-unread')).toBe('true')
  }
  await rows[0].getByRole('button', { name: 'Mark read', exact: true }).click({ timeout: 5000 })
  await expect.poll(() => rows[1].getAttribute('data-unread')).toBeNull()
  await pages[1].goto(origin)
  await pages[1].getByRole('button', { name: /^Notifications/ }).click({ timeout: 12000 })
  await rows[1].waitFor({ timeout: 5000 })
  expect(await rows[1].getAttribute('data-unread')).toBeNull()
})

it('shares committed inbox changes across independent devices and deduplicates concurrent retries', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const { auth, origin, sessions, spki } = await startDeviceListener(scaffold.ctx)
  const browser = await chromium.launch({ args: ['--ignore-certificate-errors-spki-list=' + spki] })
  onTestFinished(() => browser.close())
  const owner = await newEnglishPage(browser)
  const first = await newEnglishPage(browser)
  const second = await newEnglishPage(browser)
  const pages = [owner, first, second]
  for (const page of pages) {
    await page.goto(page === owner ? scaffold.authenticatedUrl : auth.invite(origin).url)
    await page.getByRole('button', { name: /^Notifications/ }).click({ timeout: 10000 })
  }
  const devices = await auth.devices()
  expect(devices).toHaveLength(2)
  const growth = (page: typeof first, command: object) =>
    desktopRemote(page, 'trueNorthGrowth/execute', { commandId: randomUUID(), command })
  const created = await growth(owner, { kind: 'createTodo', input: { name: 'Shared overdue item', planDate: '2020-01-01' } })
  expect(created).toMatchObject({ status: 'applied' })
  const todo = (await scaffold.ctx.trueNorthGrowth.snapshot()).todos.find(row => row.name === 'Shared overdue item')
  if (!todo) throw new Error('Missing shared todo')
  const change = { kind: 'transition', collection: 'todos', id: todo.id, action: 'complete' }
  const doneAt = '2020-01-02T01:00:00.000Z'
  expect(await growth(first, { ...change, expectedRevision: 1, doneAt })).toMatchObject({ status: 'applied' })
  expect(await growth(second, { ...change, expectedRevision: 1 })).toMatchObject({ status: 'conflict' })
  expect(await growth(second, { ...change, expectedRevision: 2, doneAt: '2020-01-01T01:00:00.000Z' })).toMatchObject({ status: 'applied' })
  expect(await growth(owner, { ...change, expectedRevision: 3, action: 'restore' })).toMatchObject({ status: 'applied' })
  for (const page of pages) {
    expect(await desktopRemote(page, 'trueNorthGrowth/snapshot', {})).toMatchObject({
      todos: [{ id: todo.id, revision: 4, status: 'todo', doneAt: null }],
    })
  }
  const inbox = scaffold.ctx.trueNorthNotifications
  await desktopRemote(owner, 'trueNorthNotifications/markAllRead', { commandId: randomUUID() })
  expect((await inbox.snapshot()).unreadCount).toBe(0)
  const item = { source: 'device-test', dedupeKey: 'one', title: 'Shared notification', body: 'Host', target: null }
  await Promise.all([inbox.upsert(item), inbox.upsert(item)])
  expect((await inbox.snapshot()).unreadCount).toBe(1)
  for (const page of pages) await expect.poll(() => page.getByText(item.title).count()).toBe(1)
  const commandId = randomUUID()
  const mark = (page: typeof first) => desktopRemote(page, 'trueNorthNotifications/markAllRead', { commandId })
  const receipt = { status: 'applied', affected: 1 }
  expect(await Promise.all([mark(first), mark(second)])).toEqual([receipt, receipt])
  for (const page of pages) {
    const row = page.getByRole('article').filter({ hasText: item.title })
    await expect.poll(() => row.getAttribute('data-unread')).toBeNull()
  }
  await inbox.upsert({ ...item, dedupeKey: 'two', title: 'Later notification' })
  expect(await mark(second)).toEqual(receipt)
  expect((await inbox.snapshot()).unreadCount).toBe(1)
  const [device] = devices
  if (!device) throw new Error('Missing device')
  await sessions.revoke(device.id)
  await first.getByText(/Open a new link/).waitFor({ timeout: 5000 })
  await second.getByRole('article').filter({ hasText: 'Later notification' }).getByRole('button', { name: 'Mark read', exact: true }).click()
  await expect.poll(() => inbox.snapshot().then(state => state.unreadCount)).toBe(0)
  expect(await second.evaluate(async () => (await fetch('/auth/session')).status)).toBe(204)
  expect((await owner.request.get(new URL(scaffold.authenticatedUrl).origin)).status()).toBe(200)
})
