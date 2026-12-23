/** The original mind engine retains domain records through view controls and theme changes. */
import { businessBrowser, businessUrl } from './device-listener.ts'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { expect, it, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type { GrowthCommand, GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { openTrueNorthPlugin } from './true-north-support.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/true-north-growth-canvas', import.meta.url))
const ROOT_TITLE = 'A long personal goal that retains its original mind map engine and complete goal hierarchy'
const CHILD_TITLE = 'A child result whose reviewed domain record survives folding and canvas zoom'

it('keeps goal records through native folding, dark theme and a constrained canvas', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const root = await scaffold.ctx.trueNorthGrowth.execute({ kind: 'createGoal', input: { name: ROOT_TITLE, type: 'vision' } }, brandString<GrowthCommandId>('mind-root'))
  if (root.status !== 'applied') throw new Error(JSON.stringify(root))
  const parent = (await scaffold.ctx.trueNorthGrowth.snapshot()).goals.find(row => row.name === ROOT_TITLE)
  if (!parent) throw new Error('The seeded root goal is unavailable')
  const child = await scaffold.ctx.trueNorthGrowth.execute({ kind: 'createGoal', input: { name: CHILD_TITLE, type: 'result', parentId: parent.id } }, brandString<GrowthCommandId>('mind-child'))
  if (child.status !== 'applied') throw new Error(JSON.stringify(child))
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser), tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  await openTrueNorthPlugin(page, 'Growth')
  const growth = page.getByRole('region', { name: 'Growth', exact: true })
  await growth.getByRole('button', { name: 'Goals', exact: true }).click()
  await page.setViewportSize({ width: 1920, height: 960 })
  const goal = growth.getByRole('button', { name: ROOT_TITLE, exact: true })
  await goal.click()
  const inspector = growth.getByRole('region', { name: 'Associated record', exact: true })
  await inspector.waitFor()
  for (const width of [1920, 1440, 1280, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(async () => {
      const [title, detail] = await Promise.all([goal.boundingBox(), inspector.boundingBox()])
      if (!title || !detail || detail.x + detail.width > width) return false
      return width >= 1280 ? detail.x >= title.x + title.width : detail.y > title.y
    }).toBe(true)
    if (artifacts) await page.screenshot({ path: join(artifacts, `goal-${width}.png`), animations: 'disabled' })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await growth.getByRole('button', { name: 'Close', exact: true }).click()
  await inspector.waitFor({ state: 'hidden' })
  await growth.getByRole('button', { name: 'Mind map', exact: true }).click()
  const canvas = growth.getByRole('application', { name: 'Frame canvas', exact: true })
  const rootCell = canvas.locator('[data-cell-kind="mind-root"]')
  await rootCell.hover()
  await canvas.getByRole('button', { name: 'Collapse children', exact: true }).click()
  expect(await canvas.locator('[data-cell-kind="mind-child"]').count()).toBe(0)
  await canvas.getByRole('button', { name: 'Expand children', exact: true }).press('Space')
  await expect.poll(() => canvas.locator('[data-cell-kind="mind-child"]').count()).toBe(1)
  const before = await scaffold.ctx.trueNorthGrowth.snapshot()
  expect(before.goals.map(row => row.name).sort()).toEqual([ROOT_TITLE, CHILD_TITLE].sort())
  const light = await canvas.evaluate(element => getComputedStyle(element).backgroundColor)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'growth-original-canvas-light.png'), animations: 'disabled' })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => canvas.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(light)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'growth-original-canvas-dark.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await growth.getByRole('button', { name: 'Reset view', exact: true }).click()
  await canvas.scrollIntoViewIfNeeded()
  const bounds = await canvas.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'growth-original-canvas-dark-390.png'), animations: 'disabled' })
  const aria = await captureStableAria(page, '[aria-label="Mind map"]', scaffold.workspaceCwd)
  if (artifacts) await writeFile(join(artifacts, 'growth-original-engine.aria.md'), `${aria}\n`)
  await compareOrRefreshGolden(join(EXPECTED, 'original-engine.expected.md'), aria, webSnapshotMode())
  expect((await scaffold.ctx.trueNorthGrowth.snapshot()).goals).toEqual(before.goals)
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})

it('acts on a selected task hierarchy from the calendar and marks the exact habit check-in missed', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const growth = scaffold.ctx.trueNorthGrowth
  const execute = async (key: string, command: GrowthCommand) => {
    const result = await growth.execute(command, brandString<GrowthCommandId>(key))
    if (result.status !== 'applied') throw new Error(JSON.stringify(result))
    return result.output.id
  }
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
  const goalId = await execute('organizer-goal', {
    kind: 'createGoal', input: { name: 'House projects', type: 'vision' },
  })
  const parentId = await execute('organizer-task', {
    kind: 'createTask',
    input: { name: 'Paint the hallway', goalId, startAt: `${day}T08:00:00+08:00`, endAt: `${day}T18:00:00+08:00` },
  })
  const first = await execute('organizer-first-child', {
    kind: 'createTask', input: { name: 'Check the samples', parentId },
  })
  const second = await execute('organizer-second-child', {
    kind: 'createTask', input: { name: 'Buy paint', parentId },
  })
  const near = await execute('organizer-near', {
    kind: 'createTodo', input: { name: 'Pick up brushes', planDate: new Date(Date.parse(day) + 2 * 86400000).toISOString().slice(0, 10) },
  })
  const errand = await execute('organizer-todo', {
    kind: 'createTodo', input: { name: 'Collect the paint', planDate: '2099-12-31' },
  })
  const habit = await execute('organizer-habit', {
    kind: 'createHabit',
    input: { name: 'Tidy the entryway', goalIds: [goalId],
      rule: { repeatMode: 'daily', repeatStartDate: day, repeatEndMode: 'forever' } },
  })
  const cycle = (await growth.snapshot()).habits.find(row => row.id === habit)?.cycleTodoId
  if (!cycle) throw new Error('The fixture habit has no current occurrence')
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  await openTrueNorthPlugin(page, 'Growth')
  const plugin = page.getByRole('region', { name: 'Growth', exact: true })
  await plugin.getByRole('button', { name: 'Tasks', exact: true }).click()
  await plugin.getByRole('heading', { name: 'House projects', exact: true }).waitFor()
  await plugin.getByText('0 of 3 tasks done', { exact: true }).waitFor()
  await plugin.getByRole('button', { name: 'Todos', exact: true }).click()
  const paint = plugin.getByRole('checkbox', { name: 'Complete Collect the paint' })
  await plugin.getByRole('checkbox', { name: 'Complete Tidy the entryway' }).waitFor()
  expect(await paint.count()).toBe(0)
  await plugin.getByRole('region', { name: 'Later', exact: true })
    .getByRole('checkbox', { name: 'Complete Pick up brushes' }).click()
  await expect.poll(async () => (await growth.snapshot()).todos.find(row => row.id === near)?.status).toBe('done')
  await plugin.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsNav = plugin.getByRole('navigation', { name: 'Settings categories', exact: true })
  await settingsNav.waitFor()
  await settingsNav.getByRole('button', { name: 'Todo reminders', exact: true }).click()
  await plugin.getByRole('form', { name: 'Reminder settings', exact: true }).waitFor()
  await settingsNav.getByRole('button', { name: 'Upcoming todos', exact: true }).click()
  const settings = plugin.getByRole('form', { name: 'Upcoming todos' })
  await settings.getByRole('spinbutton', { name: 'Todos Days ahead' }).fill('0')
  await settings.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await growth.snapshot()).agendaSettings.settings.todo).toBe(0)
  await plugin.getByRole('button', { name: 'Todos', exact: true }).click()
  await plugin.getByRole('button', { name: 'All', exact: true }).click()
  await plugin.getByRole('article').filter({ hasText: 'Collect the paint' }).getByRole('button', { name: 'Complete', exact: true }).click()
  await page.getByRole('dialog', { name: 'Confirm action' }).getByRole('button', { name: 'Confirm action' }).click()
  await expect.poll(async () => (await growth.snapshot()).todos.find(row => row.id === errand)?.status).toBe('done')
  await plugin.getByRole('button', { name: 'Tasks', exact: true }).click()
  await plugin.getByRole('button', { name: 'Task calendar', exact: true }).click()
  const calendar = plugin.getByRole('region', { name: 'Task calendar', exact: true })
  const today = calendar.locator('button[aria-current="date"]')
  await today.click()
  const other = calendar.locator('td:not([data-today]) button[aria-pressed]').first()
  await other.hover()
  const dayFill = (button: HTMLElement | SVGElement) => getComputedStyle(button.closest('td')!).backgroundColor
  const selectedFill = await today.evaluate(dayFill)
  expect(selectedFill).not.toBe('rgba(0, 0, 0, 0)')
  expect(await other.evaluate(dayFill)).toBe(selectedFill)
  await today.hover()
  const highlights = await today.evaluate((button) => {
    const numeral = button.querySelector('span')!
    const style = getComputedStyle(numeral)
    return {
      container: getComputedStyle(button).backgroundColor,
      fill: style.backgroundColor,
      text: style.color,
      radius: parseFloat(style.borderTopLeftRadius),
      height: numeral.getBoundingClientRect().height,
    }
  })
  expect(highlights.container).toBe('rgba(0, 0, 0, 0)')
  expect(highlights.fill).toBe('rgb(8, 120, 91)')
  expect(highlights.text).toBe('rgb(255, 255, 255)')
  expect(highlights.radius).toBeGreaterThan(0)
  expect(highlights.radius).toBeLessThan(highlights.height / 2)
  await calendar.getByRole('button', { name: 'Check the samples', exact: true }).click()
  const detail = plugin.getByRole('region', { name: 'Associated record', exact: true })
  await expect.poll(() => detail.getByRole('heading', { name: 'Check the samples' }).evaluate(node =>
    node.ownerDocument.activeElement === node,
  )).toBe(true)
  const tree = detail.getByRole('navigation', { name: 'Task hierarchy' })
  const disclosure = tree.getByText('Child tasks (2)', { exact: true })
  await disclosure.click()
  expect(await tree.getByRole('button', { name: /Buy paint/u }).count()).toBe(0)
  await disclosure.press('Space')
  await tree.getByRole('button', { name: /Buy paint/u }).click()
  await detail.getByRole('button', { name: 'Start', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'Confirm action' })
  await dialog.getByRole('button', { name: 'Confirm action' }).click()
  await detail.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  expect(await calendar.isVisible()).toBe(true)
  expect((await growth.snapshot()).tasks.find(row => row.id === first)?.status).toBe('todo')
  expect((await growth.snapshot()).tasks.find(row => row.id === second)?.status).toBe('doing')
  await page.setViewportSize({ width: 390, height: 844 })
  await tree.scrollIntoViewIfNeeded()
  const bounds = await tree.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  const hierarchy = await captureStableAria(page, '[aria-label="Task hierarchy"]', scaffold.workspaceCwd)
  await compareOrRefreshGolden(join(EXPECTED, 'task-hierarchy.expected.md'), hierarchy, webSnapshotMode())
  await plugin.getByRole('button', { name: 'Habits', exact: true }).click()
  await plugin.getByRole('button', { name: 'Mark this check-in as missed', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Confirm action' })
  await dialog.getByRole('button', { name: 'Confirm action' }).click()
  await expect.poll(async () => (await growth.snapshot()).todos.find(row => row.id === cycle)?.status).toBe('abandoned')
  const continued = (await growth.snapshot()).habits.find(row => row.id === habit)
  expect(continued?.status).toBe('active')
  expect(continued?.cycleTodoId).not.toBe(cycle)
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})
