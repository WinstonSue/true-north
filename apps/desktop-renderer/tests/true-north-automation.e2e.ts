/** Published time-trigger workflows use real task admission, confirmations and native business receipts. */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type {} from '@deepseek-ai/dsh-schedule'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'
import { openTrueNorthPlugin, pickDesignOption, readDesignSelectLabel } from './true-north-support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/true-north-automation', import.meta.url))

it('publishes a time trigger, schedules a fixed version and retains reviewed executions after task deletion', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser), tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  try {
    await page.goto(scaffold.authenticatedUrl)
    const navigation = page.getByRole('navigation', { name: 'Global panels' })
    const automation = navigation.getByRole('button', { name: 'Automation', exact: true })
    await openTrueNorthPlugin(page, 'Workflows')
    const workflow = page.getByRole('region', { name: 'Workflows', exact: true })
    await workflow.getByRole('button', { name: 'New workflow', exact: true }).click()
    await workflow.getByRole('textbox', { name: 'Name', exact: true }).fill('Daily reviewed todo')
    await pickDesignOption(page, workflow.getByRole('combobox', { name: 'Start event', exact: true }), 'Time trigger')
    const palette = workflow.getByRole('complementary', { name: 'Node catalog', exact: true })
    await palette.getByRole('searchbox', { name: 'Search nodes', exact: true }).fill('Review todo')
    await palette.getByRole('button', { name: 'Review todo', exact: true }).click()
    const inspector = workflow.getByRole('region', { name: 'Configure step', exact: true })
    await inspector.locator('[aria-label="Name · Input mode"]').first().getByRole('button', { name: 'Fixed value', exact: true }).click()
    await inspector.getByRole('textbox', { name: 'Name', exact: true }).first().fill('Prepared by a scheduled workflow')
    await workflow.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.title === 'Daily reviewed todo')?.currentVersion).toBe(1)
    const publishedNow = (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.title === 'Daily reviewed todo')
    if (publishedNow?.currentVersion !== 1) throw new Error(`Publication failed: ${JSON.stringify(publishedNow)}`)
    await page.getByRole('navigation', { name: 'Automation', exact: true })
      .getByRole('button', { name: 'Scheduled tasks', exact: true }).click()
    const schedules = page.getByRole('region', { name: 'Workflow schedules', exact: true })
    const taskManager = page.getByTestId('task-manager-page')
    const [plansHeading, instructionsHeading] = await Promise.all([
      taskManager.getByRole('heading', { level: 2, name: 'Workflow schedules', exact: true }).boundingBox(),
      taskManager.getByRole('heading', { level: 2, name: 'Scheduled instructions', exact: true }).boundingBox(),
    ])
    if (!plansHeading || !instructionsHeading) throw new Error('Automation section headings are unavailable')
    expect(plansHeading.x).toBe(instructionsHeading.x)
    expect(plansHeading.height).toBe(instructionsHeading.height)
    expect(instructionsHeading.y - plansHeading.y).toBeLessThan(80)
    const localNavigation = taskManager.getByRole('navigation', { name: 'Automation', exact: true })
    const headerChrome = await localNavigation.evaluate((element) => {
      const header = element.closest<HTMLElement>('[data-panel-header]')
      const heading = header?.querySelector<HTMLElement>('h1')
      const root = document.documentElement
      const previous = root.getAttribute('data-platform')
      const clearance = root.style.getPropertyValue('--dsh-frame-leading-clearance')
      try {
        root.setAttribute('data-platform', 'darwin')
        const headerTop = header?.getBoundingClientRect().top ?? -1
        const draggable = header?.hasAttribute('data-window-drag') ?? false
        const baseLeft = heading?.getBoundingClientRect().left ?? -1
        root.style.setProperty('--dsh-frame-leading-clearance', '160px')
        const shiftedLeft = heading?.getBoundingClientRect().left ?? -1
        return { headerTop, draggable, horizontalShift: Math.round(shiftedLeft - baseLeft) }
      } finally {
        if (previous === null) root.removeAttribute('data-platform')
        else root.setAttribute('data-platform', previous)
        if (clearance) root.style.setProperty('--dsh-frame-leading-clearance', clearance)
        else root.style.removeProperty('--dsh-frame-leading-clearance')
      }
    })
    expect(headerChrome.headerTop).toBe(0)
    expect(headerChrome.draggable).toBe(true)
    expect(headerChrome.horizontalShift).toBeGreaterThanOrEqual(130)
    await localNavigation.getByRole('button', { name: 'Workflows', exact: true }).click()
    await workflow.getByRole('button', { name: 'Create schedule', exact: true }).click()
    const name = schedules.getByRole('textbox', { name: 'Schedule name', exact: true })
    await name.fill('Daily review schedule with a deliberately long readable title')
    await schedules.getByRole('button', { name: /^Repeat / }).click()
    await page.getByRole('menuitem', { name: 'Custom', exact: true }).click()
    await schedules.getByRole('textbox', { name: 'Customize', exact: true }).fill('DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY')
    await page.getByRole('navigation', { name: 'Automation', exact: true }).getByRole('button', { name: 'Workflows', exact: true }).click()
    await page.getByRole('navigation', { name: 'Automation', exact: true }).getByRole('button', { name: 'Scheduled tasks', exact: true }).click()
    expect(await name.inputValue()).toBe('Daily review schedule with a deliberately long readable title')
    await expect.poll(() => readDesignSelectLabel(schedules.getByRole('combobox', { name: 'Published version', exact: true }))).toBe('Version 1')
    await schedules.getByRole('button', { name: 'Save schedule', exact: true }).click()
    await expect.poll(async () => (await scaffold.ctx.schedule.catalog()).length).toBe(1)
    const task = (await scaffold.ctx.schedule.catalog())[0]!
    if (!('execution' in task)) throw new Error('Expected a workflow task')
    expect(task.execution).toMatchObject({ kind: 'true-north-workflow', payload: { definitionVersion: 1 } })
    expect(task).not.toHaveProperty('prompt')
    expect(task).not.toHaveProperty('target')
    expect(scaffold.ctx.agents.list()).toEqual([])
    const definition = (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.title === 'Daily reviewed todo')!
    await scaffold.ctx.trueNorthWorkflow.publishDefinition(definition.id, definition.revision)
    const row = schedules.getByRole('article').filter({ hasText: task.title })
    if (artifacts) await page.screenshot({ path: join(artifacts, 'automation-populated-light.png'), animations: 'disabled' })
    await row.getByRole('button', { name: 'Run now', exact: true }).click()
    await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('awaiting_interaction')
    const accepted = (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]!
    expect(accepted.origin).toMatchObject({ kind: 'schedule', definitionVersion: 1, taskId: task.id })
    expect((await scaffold.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(0)
    if (artifacts) await page.screenshot({ path: join(artifacts, 'automation-awaiting-confirmation.png'), animations: 'disabled' })
    await row.getByRole('button', { name: 'Awaiting confirmation', exact: true }).click()
    await expect.poll(() => automation.getAttribute('aria-current')).toBe('page')
    const run = page.getByRole('dialog', { name: 'Daily reviewed todo', exact: true })
    expect(await run.getByRole('button', { name: 'Detach source', exact: true }).count()).toBe(0)
    await run.getByRole('button', { name: 'Review', exact: true }).first().click()
    const review = page.getByRole('dialog', { name: 'Review workflow action', exact: true })
    await review.getByRole('button', { name: 'Confirm action', exact: true }).click()
    await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('completed')
    expect((await scaffold.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(1)
    await automation.click()
    await row.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect.poll(() => readDesignSelectLabel(schedules.getByRole('combobox', { name: 'Published version', exact: true }))).toBe('Version 1')
    await pickDesignOption(page, schedules.getByRole('combobox', { name: 'Published version', exact: true }), 'Version 2')
    await schedules.getByRole('button', { name: 'Save schedule', exact: true }).click()
    await expect.poll(async () => scaffold.ctx.schedule.view({ id: task.id }))
      .toMatchObject({ execution: { payload: { definitionVersion: 2 } } })
    expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.origin).toMatchObject({ definitionVersion: 1 })
    await row.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect.poll(async () => (await scaffold.ctx.schedule.view({ id: task.id }))).toMatchObject({ status: 'paused' })
    await row.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect.poll(async () => scaffold.ctx.schedule.view({ id: task.id })).toMatchObject({ status: 'active' })
    await row.getByRole('button', { name: 'Delete schedule', exact: true }).click()
    await page.getByRole('dialog', { name: 'Delete schedule', exact: true }).getByRole('button', { name: 'Delete schedule', exact: true }).click()
    await expect.poll(async () => (await scaffold.ctx.schedule.catalog()).length).toBe(0)
    expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).plans).toHaveLength(1)
    expect(scaffold.ctx.agents.list()).toEqual([])
    await compareOrRefreshGolden(join(EXPECTED, 'automation-tasks.expected.md'),
      await captureStableAria(page, '[data-testid="task-manager-page"]', scaffold.workspaceCwd), webSnapshotMode())
    if (artifacts) await page.screenshot({ path: join(artifacts, 'automation-light.png'), animations: 'disabled' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await schedules.getByRole('button', { name: 'Create schedule', exact: true }).click()
    await name.fill('Retained narrow-screen scheduling draft')
    const views = page.getByRole('navigation', { name: 'Automation', exact: true })
    await views.getByRole('button', { name: 'Workflows', exact: true }).focus()
    await page.keyboard.press('Enter')
    await views.getByRole('button', { name: 'Scheduled tasks', exact: true }).focus()
    await page.keyboard.press('Enter')
    expect(await name.inputValue()).toBe('Retained narrow-screen scheduling draft')
    await name.focus()
    await page.setViewportSize({ width: 430, height: 844 })
    expect(await name.evaluate(element => element === document.activeElement)).toBe(true)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await name.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    if (artifacts) await page.screenshot({ path: join(artifacts, 'automation-dark-390.png'), animations: 'disabled' })
    const chinese = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 }, colorScheme: 'dark' })
    await chinese.goto(scaffold.authenticatedUrl)
    await chinese.getByRole('navigation', { name: '全局面板' }).getByRole('button', { name: '自动化', exact: true }).click()
    await chinese.getByRole('region', { name: '工作流计划', exact: true }).waitFor()
    await chinese.getByRole('button', { name: '收起侧边栏', exact: true }).click()
    await chinese.setViewportSize({ width: 390, height: 844 })
    if (artifacts) await chinese.screenshot({ path: join(artifacts, 'automation-zh-dark-390.png'), animations: 'disabled' })
    expect(tripwire.pageErrors).toEqual([])
  } catch (error) {
    if (artifacts) {
      await page.screenshot({ path: join(artifacts, 'automation-failure.png'), animations: 'disabled' })
      await writeFile(join(artifacts, 'automation-failure.json'), JSON.stringify({
        aria: await page.locator('body').ariaSnapshot(), ...tripwire, workflow: await scaffold.ctx.trueNorthWorkflow.snapshot(),
      }, null, 2))
    }
    throw error
  }

})
