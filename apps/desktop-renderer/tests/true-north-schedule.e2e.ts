/** The personal distribution keeps Schedule global and preserves task edits across business navigation. */
import { businessBrowser, businessUrl } from './device-listener.ts'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'
import { openTrueNorthPlugin } from './true-north-support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/true-north-schedule', import.meta.url))

it('creates and pauses a global automation task while retaining its unsaved instruction across Plugins', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser), tripwire = watchConsole(page)
  await page.goto(await businessUrl(scaffold))
  const navigation = page.getByRole('navigation', { name: 'Global panels' })
  const launcher = page.getByRole('button', { name: 'Automation', exact: true })
  await launcher.click()
  const manager = page.getByTestId('task-manager-page')
  await expect.poll(() => launcher.getAttribute('aria-current')).toBe('page')
  await manager.getByRole('button', { name: 'New task', exact: true }).click()
  await page.getByRole('menuitem', { name: 'AI instruction', exact: true }).click()
  const editor = manager.getByRole('complementary', { name: 'Create manually', exact: true })
  await editor.getByRole('textbox', { name: 'Automation task name', exact: true }).fill('Personal weekly review')
  await editor.getByRole('textbox', { name: 'Automation task instruction', exact: true }).fill('Review my goals and upcoming tasks.')
  await editor.getByRole('button', { name: /^Repeat / }).click()
  await page.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await editor.getByRole('textbox', { name: 'Customize', exact: true })
    .fill('DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY;COUNT=1')
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  const detail = manager.getByRole('complementary', { name: 'Task details', exact: true })
  await detail.getByRole('heading', { name: 'Personal weekly review', exact: true }).waitFor()
  const task = (await scaffold.ctx.schedule.catalog()).find(row => row.title === 'Personal weekly review')
  if (!task) throw new Error('Manual schedule creation did not store a task')
  expect(task.status).toBe('active')
  const instruction = detail.getByRole('textbox', { name: 'Automation task instruction', exact: true })
  await instruction.fill('Keep this unsaved review instruction.')
  await openTrueNorthPlugin(page, 'Growth')
  await expect.poll(() => navigation.getByRole('button', { name: 'Growth', exact: true }).getAttribute('aria-current')).toBe('page')
  await launcher.click()
  await manager.getByRole('button', { name: task.title, exact: true }).click()
  expect(await instruction.inputValue()).toBe('Keep this unsaved review instruction.')
  await detail.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.schedule.view({ id: task.id })))
    .toMatchObject({ prompt: 'Keep this unsaved review instruction.' })
  await detail.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.schedule.view({ id: task.id }))).toMatchObject({ status: 'paused' })
  expect(scaffold.ctx.agents.list().flatMap(agent => agent.session.snapshotEvents())
    .filter(event => event.type === 'user/message' || event.type === 'turn/start')).toEqual([])
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) {
    await mkdir(artifacts, { recursive: true })
    await page.screenshot({ path: join(artifacts, 'schedule-restored-light.png'), animations: 'disabled' })
  }
  await compareOrRefreshGolden(join(EXPECTED, 'task-manager.expected.md'),
    await captureStableAria(page, '[data-testid="task-manager-page"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await detail.getByRole('heading', { name: 'Personal weekly review', exact: true }).waitFor()
  await expect.poll(async () => {
    const box = await detail.boundingBox()
    return box !== null && box.x >= 0 && box.x + box.width <= 390
  }).toBe(true)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'schedule-restored-dark-390.png'), animations: 'disabled' })
  expect(tripwire.pageErrors).toEqual([])
})
