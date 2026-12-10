/** Native built-in directory navigation preserves business identities and performs no domain writes. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium, type Locator, type Page } from 'playwright'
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
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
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
  await page.goto(scaffold.authenticatedUrl)
  const navigation = page.getByRole('navigation', { name: 'Global panels' })
  await navigation.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'No hidden views', exact: true }).waitFor()
  expect(await page.getByRole('menuitem', { name: /Browse other plugins|Create your plugin/ }).count()).toBe(0)
  await page.keyboard.press('Escape')
  await navigation.getByRole('button', { name: 'Unpin Automation from sidebar', exact: true }).click()
  await navigation.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Pin Automation to sidebar', exact: true }).click()
  await navigation.getByRole('button', { name: 'Automation', exact: true }).waitFor()
  const launcher = navigation.getByRole('button', { name: 'Plugins', exact: true })
  await launcher.click()
  const directory = page.getByRole('region', { name: 'Plugins', exact: true })
  const names = ['Growth', 'Expenses', 'Inventory', 'Library', 'Travel', 'Accounts']
  await expect.poll(() => directory.getByRole('button').allTextContents()).toHaveLength(6)
  expect(await directory.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))).toEqual(names)
  expect(await directory.getByText('Built-in', { exact: true }).count()).toBe(6)
  expect(await directory.getByRole('button', { name: /install|uninstall|enable|disable|update/i }).count()).toBe(0)
  for (const name of names) expect(await navigation.getByRole('button', { name, exact: true }).count()).toBe(0)
  await dragLabel(page, directory.getByRole('heading', { name: 'Plugins' }))
  await dragLabel(page, directory.getByRole('button', { name: 'Growth' }).getByText('Growth', { exact: true }))
  await page.emulateMedia({ colorScheme: 'light' })
  const aria = await captureStableAria(page, 'section[aria-label="Plugins"]', scaffold.workspaceCwd)
  if (artifacts) {
    await writeFile(join(artifacts, 'plugins-directory.aria.md'), `${aria}\n`)
    await page.screenshot({ path: join(artifacts, 'plugins-directory-light.png'), animations: 'disabled' })
  }
  await compareOrRefreshGolden(join(EXPECTED, 'directory.expected.md'), aria, webSnapshotMode())
  for (const name of names) {
    await directory.getByRole('button', { name, exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor()
    await expect.poll(() => launcher.getAttribute('aria-current')).toBe('page')
    if (name === 'Library') {
      await page.getByRole('checkbox', { name: 'Library navigation fixture' }).waitFor()
      await page.getByRole('button', { name: 'Videos', exact: true }).click()
      await page.getByText('No saved items match these filters.', { exact: true }).waitFor()
      expect(await page.getByRole('checkbox', { name: 'Library navigation fixture' }).count()).toBe(0)
    }
    await page.getByRole('button', { name: 'Back to plugins', exact: true }).click()
    await expect.poll(() => directory.getByRole('button', { name, exact: true }).evaluate(button => button === document.activeElement)).toBe(true)
  }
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
  await navigation.getByRole('button', { name: /^Inbox/ }).click()
  await page.getByRole('article').filter({ hasText: 'Directory resource notification' })
    .getByRole('button', { name: 'Open', exact: true }).click()
  await page.getByRole('heading', { name: 'Directory deep-link goal', exact: true }).waitFor()
  await expect.poll(() => launcher.getAttribute('aria-current')).toBe('page')
  await page.getByRole('button', { name: 'Back to plugins', exact: true }).click()
  await openTrueNorthPlugin(page, 'Growth')
  await page.getByRole('region', { name: 'Growth', exact: true }).getByRole('button', { name: 'Start focus', exact: true }).click()
  const timer = page.getByRole('complementary', { name: 'Focus timer', exact: true })
  await timer.getByRole('button', { name: 'Start focus', exact: true }).click()
  await page.getByRole('button', { name: 'Back to plugins', exact: true }).click()
  await timer.getByRole('button', { name: 'Pause', exact: true }).click()
  await timer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => timer.count()).toBe(0)
  await directory.getByRole('button', { name: 'Growth', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Back to plugins', exact: true }).focus()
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
  await directory.getByRole('heading', { name: 'Plugins' }).scrollIntoViewIfNeeded()
  if (artifacts) await page.screenshot({ path: join(artifacts, 'plugins-directory-dark-390.png'), animations: 'disabled' })
  const chinese = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 }, colorScheme: 'dark' })
  await chinese.goto(scaffold.authenticatedUrl)
  await chinese.getByRole('navigation', { name: '全局面板' }).getByRole('button', { name: '插件', exact: true }).click()
  const localized = chinese.getByRole('region', { name: '插件', exact: true })
  await expect.poll(() => localized.getByText('内置', { exact: true }).count()).toBe(6)
  await localized.getByRole('button', { name: '成长', exact: true }).click()
  await chinese.getByRole('button', { name: '返回插件', exact: true }).click()
  await localized.waitFor()
  await chinese.setViewportSize({ width: 390, height: 844 })
  await dragLabel(chinese, localized.getByRole('heading', { name: '插件' }))
  await dragLabel(chinese, localized.getByText('内置', { exact: true }).first())
  if (artifacts) await chinese.screenshot({ path: join(artifacts, 'plugins-directory-zh-dark-390.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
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
  await settings.getByRole('button', { name: 'Agent presets', exact: true }).click()
  for (const name of ['personal', 'Standard mode', 'PTC mode', 'Minimal mode']) {
    await settings.getByRole('button', { name: `${name === 'personal' ? 'New task default' : 'Set as new task default'}: ${name}`, exact: true }).waitFor()
  }
  expect(await settings.getByText('workflow-conflict', { exact: true }).count()).toBe(0)
  expect(await settings.getByText('Creator mode', { exact: true }).count()).toBe(0)
  await compareOrRefreshGolden(join(EXPECTED, 'presets-restored.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  if (artifacts) await page.screenshot({ path: join(artifacts, 'presets-restored-dark.png'), animations: 'disabled' })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  if (artifacts) await page.screenshot({ path: join(artifacts, 'presets-restored-light-390.png'), animations: 'disabled' })
  await chinese.setViewportSize({ width: 1440, height: 960 })
  await chinese.getByRole('button', { name: '设置', exact: true }).click()
  const chineseSettings = chinese.getByRole('dialog', { name: '设置', exact: true })
  await chineseSettings.getByRole('button', { name: '智能体工具', exact: true }).click()
  await chineseSettings.getByRole('heading', { name: '子智能体', exact: true }).waitFor()
  await chinese.setViewportSize({ width: 390, height: 844 })
  if (artifacts) await chinese.screenshot({ path: join(artifacts, 'agent-tools-zh-dark-390.png'), animations: 'disabled' })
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
