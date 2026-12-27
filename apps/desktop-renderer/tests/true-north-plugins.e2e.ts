/** Native built-in directory navigation preserves business identities and performs no domain writes. */
import { businessBrowser, businessUrl } from './device-listener.ts'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { type Locator, type Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-true-north-accounts'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'
import { openTrueNorthPlugin } from './true-north-support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/true-north-plugins', import.meta.url))

async function dragLabel(page: Page, label: Locator): Promise<void> {
  const text = await label.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const { x, y, width, height } = range.getBoundingClientRect()
    window.getSelection()?.removeAllRanges()
    return { x, y, width, height }
  })
  await page.mouse.move(text.x + 1, text.y + text.height / 2)
  await page.mouse.down()
  try {
    await page.mouse.move(text.x + text.width - 1, text.y + text.height / 2, { steps: 6 })
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
  } finally {
    await page.mouse.move(text.x + text.width, 1)
    await page.mouse.up()
  }
}

it('opens all six business pages and native automation, restores card focus and retains localized narrow-screen navigation', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser), tripwire = watchConsole(page)
  const seeded = await scaffold.ctx.trueNorthGrowth.execute({ kind: 'createGoal', input: {
    name: 'Directory deep-link goal', type: 'vision',
  } }, brandString<GrowthCommandId>('directory-navigation-goal'))
  if (seeded.status !== 'applied') throw new Error('Navigation fixture goal was not created')
  const goal = (await scaffold.ctx.trueNorthGrowth.snapshot()).goals.find(row => row.name === 'Directory deep-link goal')
  if (!goal) throw new Error('Navigation fixture goal is missing')
  await scaffold.ctx.trueNorthNotifications.upsert({ source: 'directory-navigation-test', dedupeKey: 'goal-link',
    title: 'Directory resource notification', body: 'Open the original goal record',
    target: { kind: 'entity', uri: `tn://growth/goals/${goal.id}` } })
  const bookmark = await scaffold.ctx.trueNorthLibrary.execute(
    { kind: 'saveUrlBookmark', url: 'https://example.com/library', title: 'Library navigation fixture' },
    brandString<LibraryCommandId>('directory-navigation-bookmark'),
  )
  expect(bookmark.status).toBe('applied')
  const inventoryBefore = await scaffold.ctx.trueNorthInventory.snapshot()
  const expenseBefore = await scaffold.ctx.trueNorthExpense.snapshot({})
  const growthBefore = await scaffold.ctx.trueNorthGrowth.snapshot()
  const accountsBefore = await scaffold.ctx.trueNorthAccounts.list({})
  const workflowBefore = await scaffold.ctx.trueNorthWorkflow.snapshot()
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  const navigation = page.getByRole('navigation', { name: 'Global panels' })
  await page.getByRole('button', { name: 'Automation', exact: true }).waitFor()
  expect(await navigation.getByRole('button', { name: 'More', exact: true }).count()).toBe(0)
  for (const label of [/^Notifications/, /^Automation$/, /^Settings$/]) {
    const button = page.getByRole('button', { name: label }).first()
    await expect.poll(() => button.evaluate((node) => {
      const box = node.getBoundingClientRect()
      return box.bottom <= innerHeight && box.left >= 0
        && node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })).toBe(true)
  }
  const favorites = navigation.getByRole('button', { name: 'Favorites', exact: true })
  const growthShortcut = navigation.getByRole('button', { name: 'Growth', exact: true })
  await favorites.click()
  expect(await growthShortcut.count()).toBe(0)
  await favorites.click()
  await growthShortcut.waitFor()
  const inbox = page.getByRole('button', { name: /^Notifications/ })
  const badge = inbox.locator('[aria-label$=" unread"]')
  await badge.waitFor({ timeout: 5000 })
  await expect.poll(() => badge.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return [box.width, box.height, node.closest('[title]') === null]
  })).toEqual([14, 14, true])
  const launcher = navigation.getByRole('button', { name: 'Modules', exact: true })
  await launcher.click()
  const create = page.getByRole('button', { name: 'New Session', exact: true })
  expect(await create.count()).toBe(1)
  await create.click()
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  expect(await page.getByRole('button', { name: /Default workspace|Add workspace/i }).count()).toBe(0)
  await launcher.click()
  const directory = page.getByRole('region', { name: 'Modules', exact: true })
  const names = ['Growth', 'Assets', 'Inventory', 'Library', 'Travel', 'Accounts']
  await directory.getByRole('button', { name: 'Add to favorites · Inventory' }).click()
  await navigation.getByRole('button', { name: 'Inventory', exact: true }).waitFor()
  await directory.getByRole('button', { name: 'Remove from favorites · Inventory' }).click()
  expect(await directory.getByRole('listitem').count()).toBe(6)
  expect(await directory.getByRole('button', { name: /install|uninstall|enable|disable|update/i }).count()).toBe(0)
  for (const name of names) expect(await navigation.getByRole('button', { name, exact: true }).count()).toBe(['Growth','Assets'].includes(name)?1:0)
  await dragLabel(page, directory.getByRole('heading', { name: 'Modules', exact: true }))
  await dragLabel(page, directory.getByRole('button', { name: 'Growth' }).getByText('Growth', { exact: true }))
  await page.emulateMedia({ colorScheme: 'light' })
  const aria = await captureStableAria(page, 'section[aria-label="Modules"]', scaffold.workspaceCwd)
  if (artifacts) {
    await writeFile(join(artifacts, 'plugins-directory.aria.md'), `${aria}\n`)
    await page.screenshot({ path: join(artifacts, 'plugins-directory-light.png'), animations: 'disabled' })
  }
  await compareOrRefreshGolden(join(EXPECTED, 'directory.expected.md'), aria, webSnapshotMode())
  const accents = new Set<string>()
  for (const name of names) {
    await directory.getByRole('button', { name, exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor()
    const active = ['Growth', 'Assets'].includes(name) ? navigation.getByRole('button', { name, exact: true }) : launcher
    await expect.poll(() => active.getAttribute('aria-current')).toBe('page')
    const surface = page.locator('[data-dsw-accent]').first()
    const accent = await surface.evaluate(node => getComputedStyle(node).getPropertyValue('--dsw-alias-accent').trim())
    expect(accent).not.toBe('')
    accents.add(accent)
    expect(await navigation.evaluate(node => getComputedStyle(node).getPropertyValue('--dsw-alias-accent'))).toBe('')
    if (name === 'Growth') {
      await surface.getByRole('button', { name: 'Settings', exact: true }).click()
      await surface.getByRole('button', { name: 'Task reminders', exact: true }).click()
      const reminder = surface.getByRole('switch', { name: /Remind at planned start time/ }).first()
      const initial = await reminder.getAttribute('aria-checked')
      const track = () => reminder.evaluate(node => getComputedStyle(node).backgroundColor)
      const before = await track()
      await reminder.click()
      expect(await track()).not.toBe(before)
      await reminder.click()
      expect(await reminder.getAttribute('aria-checked')).toBe(initial)
      expect(await track()).toBe(before)
    }
    if (name === 'Assets') {
      const addAccount = surface.getByRole('button', { name: 'Add account', exact: true })
      const addTransaction = surface.getByRole('button', { name: 'Add transaction', exact: true })
      const primary = await addTransaction.evaluate(node => getComputedStyle(node).backgroundColor)
      const soft = await addAccount.evaluate(node => getComputedStyle(node).backgroundColor)
      expect(soft).not.toBe(primary)
      await surface.getByRole('button', { name: 'Accounts', exact: true }).click()
      expect(await addAccount.evaluate(node => getComputedStyle(node).backgroundColor)).toBe(soft)
      await addAccount.click()
      const dialog = page.getByRole('dialog', { name: 'Add account', exact: true })
      expect(await dialog.getAttribute('data-dsw-accent')).toBe('gold')
      expect(await dialog.getByRole('button', { name: 'Save', exact: true })
        .evaluate(node => getComputedStyle(node).backgroundColor)).toBe(primary)
      const accountType = dialog.getByRole('combobox').first()
      await accountType.click()
      const popup = page.locator('.dsw-popup-gold').first()
      await popup.waitFor()
      expect(await popup.evaluate(node => getComputedStyle(node).getPropertyValue('--sue-select-option-selected-color').trim())).toBe(accent)
      await accountType.press('Escape')
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    }
    if (name === 'Library') {
      await page.getByRole('checkbox', { name: 'Library navigation fixture' }).waitFor()
      await page.getByRole('button', { name: 'Videos', exact: true }).click()
      await page.getByText('No saved items match these filters.', { exact: true }).waitFor()
      expect(await page.getByRole('checkbox', { name: 'Library navigation fixture' }).count()).toBe(0)
    }
    await page.getByRole('button', { name: 'Back to modules', exact: true }).click()
    await expect.poll(() => directory.getByRole('button', { name, exact: true }).evaluate(button => button === document.activeElement)).toBe(true)
  }
  expect(accents.size).toBe(names.length)
  await openTrueNorthPlugin(page, 'Workflows')
  const workflowPage = page.getByRole('region', { name: 'Workflows', exact: true })
  await workflowPage.getByRole('button', { name: 'New workflow', exact: true }).click()
  const workflowName = workflowPage.getByRole('textbox', { name: 'Name', exact: true })
  await workflowName.fill('Unsaved directory round-trip draft')
  await workflowName.press('ControlOrMeta+a')
  expect(await workflowName.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)))
    .toBe('Unsaved directory round-trip draft')
  await launcher.click()
  await openTrueNorthPlugin(page, 'Workflows')
  expect(await workflowPage.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Unsaved directory round-trip draft')
  await launcher.click()
  await page.getByRole('button', { name: /^Notifications/ }).click()
  await page.getByRole('article').filter({ hasText: 'Directory resource notification' })
    .getByRole('button', { name: 'Open', exact: true }).click()
  await page.getByRole('heading', { name: 'Directory deep-link goal', exact: true }).waitFor()
  await expect.poll(() => navigation.getByRole('button', { name: 'Growth', exact: true }).getAttribute('aria-current')).toBe('page')
  await page.getByRole('button', { name: 'Back to modules', exact: true }).click()
  await openTrueNorthPlugin(page, 'Growth')
  await page.getByRole('region', { name: 'Growth', exact: true }).getByRole('button', { name: 'Start focus', exact: true }).click()
  const timer = page.getByRole('complementary', { name: 'Focus timer', exact: true })
  await timer.getByRole('button', { name: 'Start focus', exact: true }).click()
  await page.getByRole('button', { name: 'Back to modules', exact: true }).click()
  await timer.getByRole('button', { name: 'Pause', exact: true }).click()
  await timer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => timer.count()).toBe(0)
  await directory.getByRole('button', { name: 'Growth', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Back to modules', exact: true }).focus()
  await page.keyboard.press('Space')
  await expect.poll(() => directory.getByRole('button', { name: 'Growth', exact: true }).evaluate(button => button === document.activeElement)).toBe(true)
  await openTrueNorthPlugin(page, 'Inventory')
  await launcher.click()
  await directory.waitFor()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of names) {
    const card = directory.getByRole('button', { name, exact: true })
    await card.scrollIntoViewIfNeeded()
    const bounds = await card.boundingBox()
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  }
  await directory.getByRole('heading', { name: 'Modules', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts) await page.screenshot({ path: join(artifacts, 'plugins-directory-dark-390.png'), animations: 'disabled' })
  const chinese = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 }, colorScheme: 'dark' })
  await chinese.goto(await businessUrl(scaffold))
  await chinese.getByRole('navigation', { name: '全局面板' }).getByRole('button', { name: '功能', exact: true }).click()
  const localized = chinese.getByRole('region', { name: '功能', exact: true })
  await expect.poll(() => localized.getByRole('listitem').count()).toBe(6)
  await localized.getByRole('button', { name: '成长', exact: true }).click()
  await chinese.getByRole('button', { name: '返回功能', exact: true }).click()
  await localized.waitFor()
  await chinese.setViewportSize({ width: 390, height: 844 })
  await dragLabel(chinese, localized.getByRole('heading', { name: '功能', exact: true }))
  await dragLabel(chinese, localized.getByText('成长', { exact: true }).first())
  if (artifacts) await chinese.screenshot({ path: join(artifacts, 'plugins-directory-zh-dark-390.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  if (process.env.DSH_TEST_REMOTE === '1') {
    expect(await settings.getByRole('button', { name: 'Agent tools' }).count()).toBe(0)
    expect(await settings.getByRole('button', { name: 'Models' }).count()).toBe(0)
  } else {
    await settings.getByRole('button', { name: 'Agent tools', exact: true }).click()
    await settings.getByRole('heading', { name: 'Shell', exact: true }).waitFor()
    await settings.getByRole('heading', { name: 'Subagent', exact: true }).waitFor()
    await settings.getByRole('textbox', { name: 'Command timeout (ms)', exact: true }).waitFor()
    if (artifacts) await page.screenshot({ path: join(artifacts, 'agent-tools-dark.png'), animations: 'disabled' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 390, height: 844 })
    if (artifacts) await page.screenshot({ path: join(artifacts, 'agent-tools-light-390.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.emulateMedia({ colorScheme: 'dark' })
  }
  await settings.getByRole('button', { name: 'Agent presets', exact: true }).click()
  for (const name of ['personal', 'Standard mode', 'PTC mode', 'Minimal mode']) {
    await settings.getByRole('button', { name: `${name === 'personal' ? 'New task default' : 'Set as new task default'}: ${name}`, exact: true }).waitFor()
  }
  expect(await settings.getByText('workflow-conflict', { exact: true }).count()).toBe(0)
  expect(await settings.getByText('Creator mode', { exact: true }).count()).toBe(0)
  await compareOrRefreshGolden(join(EXPECTED, process.env.DSH_TEST_REMOTE === '1' ? 'presets-device.expected.md' : 'presets-restored.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  if (artifacts) await page.screenshot({ path: join(artifacts, 'presets-restored-dark.png'), animations: 'disabled' })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  if (artifacts) await page.screenshot({ path: join(artifacts, 'presets-restored-light-390.png'), animations: 'disabled' })
  await chinese.setViewportSize({ width: 1440, height: 960 })
  await chinese.getByRole('button', { name: '设置', exact: true }).click()
  const chineseSettings = chinese.getByRole('dialog', { name: '设置', exact: true })
  if (process.env.DSH_TEST_REMOTE === '1') {
    await chineseSettings.getByRole('button', { name: '远程访问', exact: true }).click()
    await chineseSettings.getByRole('button', { name: '退出此浏览器' }).waitFor()
  } else {
    await chineseSettings.getByRole('button', { name: '智能体工具', exact: true }).click()
    await chineseSettings.getByRole('heading', { name: '子智能体', exact: true }).waitFor()
    await chinese.setViewportSize({ width: 390, height: 844 })
    if (artifacts) await chinese.screenshot({ path: join(artifacts, 'agent-tools-zh-dark-390.png'), animations: 'disabled' })
  }
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).items).toEqual(inventoryBefore.items)
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).movements).toEqual(inventoryBefore.movements)
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual(expenseBefore.transactions)
  expect((await scaffold.ctx.trueNorthGrowth.snapshot()).goals).toEqual(growthBefore.goals)
  expect((await scaffold.ctx.trueNorthGrowth.snapshot()).times).toEqual(growthBefore.times)
  expect((await scaffold.ctx.trueNorthAccounts.list({})).list).toEqual(accountsBefore.list)
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).plans).toEqual(workflowBefore.plans)
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions).toEqual(workflowBefore.definitions)
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})
