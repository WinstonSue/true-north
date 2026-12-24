/** Capture through the normal Electron Browser, native reader and Library review. */
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type { LibrarySnapshot } from '@deepseek-ai/dsh-true-north-library/types'
import { desktopRemote, launchDesktopSession } from './desktop-session.ts'
import { REPO_ROOT } from './support.ts'

const APP_PATCH = join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml')
const ZHIHU = 'https://daily.zhihu.com/story/4825166'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO3sAAAAASUVORK5CYII=', 'base64')
const supported = process.platform === 'darwin' || process.platform === 'win32'

async function visibleGuest(application: ElectronApplication, url: string): Promise<number | undefined> {
  return application.evaluate(({ BrowserWindow, WebContentsView }, target) => {
    for (const window of BrowserWindow.getAllWindows()) {
      const guest = window.contentView.children.find(view =>
        view instanceof WebContentsView && view.getVisible() && view.webContents.getURL() === target,
      )
      if (guest instanceof WebContentsView) return guest.webContents.id
    }
    return undefined
  }, url)
}

async function navigate(page: Page, url: string): Promise<void> {
  const address = page.getByRole('textbox', { name: 'Enter an HTTP(S) address' })
  await address.fill(url)
  await address.press('Enter')
  await expect.poll(() => page.getByRole('button', { name: 'Capture to Library', exact: true }).isEnabled()).toBe(true)
}

it.skipIf(!supported || process.env.DSH_EXAMPLE_MODE !== 'lib')('bookmarks, captures and reopens webpages in the native Browser', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/article' }).end()
      return
    }
    if (request.url === '/dot.png') {
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG)
      return
    }
    const login = request.url === '/login'
    const body = login
      ? '<h1>Sign in</h1><form><input type="password"><button>Sign in</button></form>'
      : request.url === '/empty' ? '<nav>No article</nav>'
        : '<main><nav>Navigation sample</nav><article><h1>Local article</h1><p>Ordinary body captured from Electron.</p><img src="/dot.png"></article></main>'
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'fixture=reader; Path=/' })
      .end(`<title>${login ? 'Sign in' : 'Local article'}</title><style>body{min-height:2000px}</style>${body}`)
  })
  server.listen(0, '127.0.0.1')
  onTestFinished(() => new Promise<void>((resolve, reject) => server.close((error) => { if (error) reject(error); else resolve() })))
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('HTTP fixture did not bind a loopback port')
  const origin = `http://127.0.0.1:${address.port}`

  const fixture = await launchDesktopSession([APP_PATCH], {})
  onTestFinished(() => fixture.close())
  const { page, application } = fixture
  await application.evaluate(({ session }, { target, png }) => {
    session.fromPartition('persist:embedded-browser').protocol.handle('https', request => request.url === target
      ? new Response('<title>Daily fixture</title><h1 class="DailyHeader-title">Daily fixture</h1><div class="DailyRichText"><div class="RichText"><article class="content"><p>Story captured with the Zhihu Daily rule.</p><img src="https://pic1.zhimg.com/test.png"></article></div></div>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      : request.url === 'https://pic1.zhimg.com/test.png'
        ? new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } })
        : new Response(null, { status: 404 }))
  }, { target: ZHIHU, png: Array.from(PNG) })
  const workbench = page.locator('[data-sidebar-workbench-toggle]')
  await workbench.click()
  await page.locator('[data-sidebar-right-guide-entry="browser"]').click()

  async function library(): Promise<LibrarySnapshot> {
    return await desktopRemote(page, 'trueNorthLibrary/snapshot', { query: { kind: 'document' } }) as LibrarySnapshot
  }
  async function bookmarks(): Promise<LibrarySnapshot['items']> {
    const snapshot = await desktopRemote(page, 'trueNorthLibrary/snapshot', { query: { kind: 'bookmark' } }) as LibrarySnapshot
    return snapshot.items
  }
  const capture = page.getByRole('button', { name: 'Capture to Library', exact: true })
  const review = page.getByRole('region', { name: 'Review Library capture' })
  const markdown = review.getByRole('textbox', { name: 'Captured Markdown' })
  const save = review.getByRole('button', { name: 'Confirm and save' })
  const article = `${origin}/article`
  await navigate(page, origin + '/redirect')
  const guest = await visibleGuest(application, article)
  if (guest === undefined) throw new Error('The redirected article has no visible native Browser view')
  const bookmark = page.getByRole('button', { name: 'Bookmark page', exact: true })
  await bookmark.click()
  const saved = page.getByText('The page was bookmarked.', { exact: true })
  await saved.waitFor()
  const original = await bookmarks()
  expect(original).toMatchObject([{ url: article, title: 'Local article' }])
  await saved.waitFor({ state: 'hidden' })

  const column = page.locator('[data-sidebar-right-panel]')
  const originalTab = column.getByRole('tab').filter({ hasText: /^Local article$/u })
  await column.getByRole('button', { name: 'New tab', exact: true }).click()
  await column.locator('[data-sidebar-right-guide-entry="browser"]').click()
  const otherUrl = origin + '/login'
  await navigate(page, otherUrl)
  await expect.poll(() => visibleGuest(application, otherUrl)).toBeDefined()
  await expect.poll(() => visibleGuest(application, article)).toBeUndefined()
  await originalTab.click()
  await expect.poll(() => visibleGuest(application, article)).toBe(guest)
  await bookmark.click()
  await page.getByText('The page is already bookmarked.', { exact: true }).waitFor()
  expect(await bookmarks()).toEqual(original)
  await page.getByText('The page is already bookmarked.', { exact: true }).waitFor({ state: 'hidden' })
  await application.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript('window.scrollTo(0, 420)'), guest)
  await workbench.click()
  await expect.poll(() => visibleGuest(application, article)).toBeUndefined()
  await page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: 'Modules', exact: true }).click()
  await workbench.click()
  await expect.poll(() => visibleGuest(application, article)).toBe(guest)
  expect(await application.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript('[window.scrollY, document.cookie]'), guest))
    .toEqual([420, 'fixture=reader'])
  await application.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
    'document.cookie = "browser-session=retained; path=/"',
  ), guest)
  await capture.hover()
  const tooltip = page.getByRole('tooltip').filter({ hasText: 'Capture to Library' })
  await tooltip.waitFor({ timeout: 8_000 }).catch(async (error: unknown) => {
    const geometry = await page.evaluate(() => [...document.querySelectorAll('[role="tooltip"], [data-sidebar-browser-stage], [aria-label="Capture to Library"]')]
      .map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { label: element.getAttribute('aria-label') ?? element.textContent, hovered: element.matches(':hover'),
          x, y, width, height, visibility: getComputedStyle(element).visibility }
      }))
    throw new Error(`Capture hint did not appear: ${JSON.stringify(geometry)}`, { cause: error })
  })
  const hint = await tooltip.boundingBox(), stage = await page.locator('[data-sidebar-browser-stage]:visible').boundingBox()
  expect(hint && stage && hint.y + hint.height <= stage.y).toBe(true)
  expect(await visibleGuest(application, article)).toBe(guest)
  await capture.click()
  await review.waitFor()
  await expect.poll(() => markdown.inputValue()).toContain('Ordinary body captured from Electron.')
  expect(await markdown.inputValue()).not.toContain('Navigation sample')
  await review.getByText('Images kept as remote references: 1', { exact: true }).waitFor()
  await review.getByText('Unsupported image URL', { exact: true }).waitFor()
  await markdown.press('ControlOrMeta+a')
  expect(await markdown.evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd)))
    .toContain('Ordinary body captured from Electron.')
  expect((await library()).items).toEqual([])
  await save.click()
  await expect.poll(async () => (await library()).items.map(item => item.url)).toContain(article)
  await expect.poll(() => capture.isEnabled()).toBe(true)

  await navigate(page, ZHIHU)
  await capture.click()
  await expect.poll(() => markdown.inputValue()).toContain('Story captured with the Zhihu Daily rule.')
  await review.getByText('Images saved offline: 1', { exact: true }).waitFor()
  await save.click()
  await expect.poll(async () => (await library()).items.map(item => item.url)).toContain(ZHIHU)
  await expect.poll(() => capture.isEnabled()).toBe(true)

  for (const [path, message] of [
    ['/login', 'This page requires login or refused access. Complete it in Browser before capturing again.'],
    ['/empty', 'The capture contains no readable article. Return to Browser and retry after it finishes loading.'],
  ] as const) {
    await navigate(page, origin + path)
    await capture.click()
    await review.getByText(message, { exact: true }).waitFor()
    expect(await save.isDisabled()).toBe(true)
    await review.getByRole('button', { name: 'Discard capture' }).click()
  }
  expect((await library()).items).toHaveLength(2)

  const plugins = page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: 'Modules', exact: true })
  await plugins.click()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('heading', { name: 'Library', level: 1, exact: true }).waitFor()
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === 'dsh-app://app/')
    if (!window) throw new Error('Desktop workspace is unavailable')
    window.setContentSize(1437, 887)
    window.webContents.setZoomFactor(1.2)
  })
  await page.getByRole('button', { name: 'Bookmarks', exact: true }).click()
  await page.getByRole('article').filter({ has: page.getByRole('checkbox', { name: 'Local article', exact: true }) })
    .getByRole('button', { name: 'Open webpage', exact: true }).click()
  await expect.poll(() => visibleGuest(application, article)).toBeDefined()
  const reopened = await visibleGuest(application, article)
  expect(reopened).not.toBe(guest)
  expect(await application.evaluate(({ webContents }, id) => {
    return id === undefined ? undefined : webContents.fromId(id)?.executeJavaScript('document.cookie')
  }, reopened)).toContain('browser-session=retained')

  const accountUrl = origin + '/account'
  await desktopRemote(page, 'trueNorthAccounts/create', {
    input: { platform: 'Native Browser fixture', account: 'example', loginUrl: accountUrl },
  })
  await plugins.click()
  await page.getByRole('button', { name: 'Accounts', exact: true }).click()
  await page.getByRole('button', { name: accountUrl, exact: true }).click()
  await expect.poll(() => visibleGuest(application, accountUrl)).toBeDefined()
})
