/** Real business graph authoring, reviewed native ledger execution and inverse actions. */
import { businessBrowser, businessUrl } from './device-listener.ts'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { expect, it, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import type { WorkflowContributionId } from '@deepseek-ai/dsh-true-north-workflow/types'
import {
  acknowledgeReloadConnectionLoss,
  captureStableAria,
  compareOrRefreshGolden,
  launchWebScaffold,
  watchConsole,
  webSnapshotMode,
} from './scaffold.ts'
import { openTrueNorthPlugin, pickDesignOption, readDesignSelectLabel } from './true-north-support.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/true-north-workflow', import.meta.url))
const TITLE = 'Reviewed household receipt workflow — confirmation, ledger and compensation'
const SOURCE = 'Workflow source record — a long household receipt name for groceries, shared meals and travel expenses'

it('authors and publishes a paired workflow, reviews currency, executes once and compensates through the native ledger', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const source = await scaffold.ctx.trueNorthExpense.execute(
    {
      kind: 'createTransaction',
      input: {
        type: 'expense',
        amount: 1,
        currency: 'CNY',
        category: 'other_expense',
        description: SOURCE,
        transactionDateTime: '2026-10-01T04:00:00.000Z',
      },
    },
    brandString<ExpenseCommandId>('workflow-source'),
  )
  if (source.status !== 'applied' || !source.output.id) throw new Error(JSON.stringify(source))
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser),
    tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  await openTrueNorthPlugin(page, 'Workflows')
  const workflow = page.getByRole('region', { name: 'Workflows', exact: true })
  await workflow.getByRole('button', { name: 'New workflow', exact: true }).click()
  await workflow.getByRole('textbox', { name: 'Name', exact: true }).fill(TITLE)
  await pickDesignOption(page, workflow.getByRole('combobox', { name: 'Start event', exact: true }), 'Transaction updated')
  await workflow.getByRole('button', { name: 'Add step after Start event', exact: true }).press('Enter')
  const insertion = page.getByRole('dialog', { name: 'Add step after Start event', exact: true })
  await insertion.getByRole('searchbox', { name: 'Search nodes', exact: true }).fill('review transaction')
  await insertion.getByRole('button', { name: 'Review transaction', exact: true }).click()
  await insertion.waitFor({ state: 'hidden' })
  await workflow
    .getByRole('region', { name: 'Steps', exact: true })
    .getByRole('button', { name: 'Book transaction', exact: true })
    .click()
  const pairedAction = workflow.getByRole('region', { name: 'Configure step', exact: true })
  expect(await pairedAction.getByRole('combobox', { name: 'Action capability', exact: true }).count()).toBe(0)
  await workflow.getByText('Input bindings', { exact: true }).and(workflow.locator('summary')).click()
  await workflow
    .getByRole('region', { name: 'Input bindings', exact: true })
    .getByRole('button', { name: 'Remove binding', exact: true })
    .click()
  await pairedAction.getByRole('button', { name: 'Restore reviewed input', exact: true }).click()
  expect(await pairedAction.getByText('Compensation: Delete transaction', { exact: true }).count()).toBe(1)
  await pairedAction.getByText('Outputs', { exact: true }).and(pairedAction.locator('summary')).click()
  const pairedMetadata = await captureStableAria(page, 'section[aria-label="Configure step"]', scaffold.workspaceCwd)
  expect(pairedMetadata).toContain('Transaction id')
  await compareOrRefreshGolden(join(EXPECTED, 'paired-action.expected.md'), pairedMetadata, webSnapshotMode())
  await workflow.getByText('Connections', { exact: true }).and(workflow.locator('summary')).click()
  const connections = await captureStableAria(page, 'section[aria-label="Connections"]', scaffold.workspaceCwd)
  expect(connections).toContain('step1 → step2')
  await compareOrRefreshGolden(join(EXPECTED, 'connections.expected.md'), connections, webSnapshotMode())
  await workflow.getByRole('button', { name: 'Canvas', exact: true }).click()
  await workflow.locator('[data-cell-kind="workflow-start"], [data-cell-kind="workflow-task"]').first().waitFor()
  await expect.poll(() => workflow.locator('[data-cell-kind="workflow-start"], [data-cell-kind="workflow-task"]').count()).toBe(3)
  const edges = workflow.locator('[data-cell-kind="workflow-edge"] path[data-edge-display]')
  await expect.poll(() => edges.count()).toBe(2)
  await expect
    .poll(() =>
      edges
        .first()
        .evaluate(element => Boolean(element.getAttribute('d')) && getComputedStyle(element).stroke !== 'none'),
    )
    .toBe(true)
  const actionCell = workflow.locator('[data-cell-id="tn-workflow-node:step2"]')
  const reviewCell = workflow.locator('[data-cell-id="tn-workflow-node:step1"]')
  await actionCell.hover()
  await workflow.locator('[data-control-node-id="tn-workflow-node:step2"][data-port-id="out"]').click()
  await reviewCell.hover()
  await workflow.locator('[data-control-node-id="tn-workflow-node:step1"][data-port-id="in"]').click()
  await expect.poll(() => workflow.getByRole('alert').allTextContents()).toEqual(['The canvas edit could not be applied. Review the current draft and try again.'])
  await expect.poll(() => workflow.locator('[data-cell-kind="workflow-edge"] [data-edge-hit]').count()).toBe(2)
  const canvasAria = await captureStableAria(page, '[role="region"][aria-label="Workflow graph"]', scaffold.workspaceCwd)
  if (artifacts) await writeFile(join(artifacts, 'workflow-original-engine.aria.md'), `${canvasAria}\n`)
  await compareOrRefreshGolden(join(EXPECTED, 'original-engine.expected.md'), canvasAria, webSnapshotMode())
  if (artifacts) await page.screenshot({ path: join(artifacts, 'workflow-canvas-light.png'), animations: 'disabled' })
  await page.emulateMedia({ colorScheme: 'dark' })
  if (artifacts) await page.screenshot({ path: join(artifacts, 'workflow-canvas-dark.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await workflow.getByRole('button', { name: 'Fit graph', exact: true }).click()
  await workflow.locator('[role="application"]').scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-canvas-dark-390.png'), animations: 'disabled' })
  await workflow.getByRole('button', { name: 'Steps', exact: true }).click()
  const publish = workflow.getByRole('button', { name: 'Publish', exact: true })
  await publish.scrollIntoViewIfNeeded()
  const publishBounds = await publish.boundingBox()
  expect(publishBounds && publishBounds.x >= 0 && publishBounds.x + publishBounds.width <= 390).toBe(true)
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-editor-dark-390.png'), animations: 'disabled' })
  await publish.click()
  await expect
    .poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.title === TITLE)?.currentVersion)
    .toBe(1)
  await workflow.getByRole('button', { name: 'Associations', exact: true }).click()
  await workflow.getByRole('button', { name: 'Associate resource', exact: true }).click()
  const association = page.getByRole('dialog', { name: 'Associate resource', exact: true })
  await pickDesignOption(page, association.getByRole('combobox', { name: 'Resource type', exact: true }), 'Transactions')
  await association.getByRole('textbox', { name: 'Search resources', exact: true }).fill('Workflow source record')
  await association.getByRole('button', { name: 'Search', exact: true }).click()
  await association.getByRole('radio', { name: /^Workflow source record/ }).check()
  const search = association.getByRole('textbox', { name: 'Search resources', exact: true })
  await search.fill('missing resource query')
  await search.press('Enter')
  await association.getByText('No matching resources', { exact: true }).waitFor()
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).associations).toHaveLength(0)
  expect(await association.getByText(SOURCE, { exact: true }).count()).toBe(1)
  await search.fill('Workflow source record')
  await search.press('Enter')
  await expect.poll(() => association.getByRole('radio', { name: /^Workflow source record/ }).isChecked()).toBe(true)
  const definition = (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.title === TITLE)
  if (!definition) throw new Error('The authored household workflow is missing')
  await pickDesignOption(page, association.getByRole('combobox', { name: 'Workflow definition', exact: true }), TITLE)
  expect(await readDesignSelectLabel(association.getByRole('combobox', { name: 'Workflow definition', exact: true }))).toBe(TITLE)
  const enabledAlignment = await association
    .getByRole('checkbox', { name: 'Enabled', exact: true })
    .evaluate((element) => {
      const checkbox = element.getBoundingClientRect(),
        label = element.parentElement?.querySelector('span')?.getBoundingClientRect()
      return label
        ? {
          horizontal: checkbox.right < label.left,
          centered: Math.abs(checkbox.y + checkbox.height / 2 - label.y - label.height / 2) < 2,
        }
        : null
    })
  expect(enabledAlignment).toEqual({ horizontal: true, centered: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-association-light.png'), animations: 'disabled' })
  await search.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await search.evaluate(element => document.activeElement === element)).toBe(true)
  await association.getByRole('heading', { name: 'Associate resource', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-association-dark-390-top.png'), animations: 'disabled' })
  await association.getByRole('button', { name: 'Save association', exact: true }).scrollIntoViewIfNeeded()
  const associationBounds = await association
    .getByRole('button', { name: 'Save association', exact: true })
    .boundingBox()
  expect(associationBounds && associationBounds.x >= 0 && associationBounds.x + associationBounds.width <= 390).toBe(
    true,
  )
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-association-dark-390.png'), animations: 'disabled' })
  const selected = await captureStableAria(
    page,
    '[role="dialog"][aria-label="Associate resource"]',
    scaffold.workspaceCwd,
  )
  expect(selected).toContain(SOURCE)
  expect(selected).toContain('Selected resource')
  if (artifacts) await writeFile(join(artifacts, 'association-named-resource-picker.aria.md'), `${selected}\n`)
  await compareOrRefreshGolden(join(EXPECTED, 'association-named-resource-picker.expected.md'), selected, webSnapshotMode())
  await association.getByRole('button', { name: 'Save association', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).associations.length).toBe(1)
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).associations[0]?.definitionId).toBe(definition.id)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await openTrueNorthPlugin(page, 'Assets')
  await page.getByRole('region', { name: 'Assets', exact: true }).getByRole('button', { name: 'Transactions', exact: true }).click()
  const expenses = page.getByRole('region', { name: 'Assets', exact: true })
  await expenses
    .locator('article')
    .filter({ hasText: 'Workflow source record' })
    .getByRole('button', { name: 'Edit', exact: true })
    .click()
  const editReceipt = page.getByRole('dialog', { name: 'Edit transaction', exact: true })
  await editReceipt.getByRole('textbox', { name: 'Description', exact: true }).fill('Source receipt reviewed')
  await editReceipt.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans.length).toBe(1)
  await openTrueNorthPlugin(page, 'Workflows')
  await workflow.getByRole('button', { name: 'Runs', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await workflow.getByRole('button', { name: 'Review transaction', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'Review workflow action', exact: true })
  expect(await review.getByRole('textbox',{ name:'Currency',exact:true }).inputValue()).toBe('CNY')
  await review.getByRole('textbox',{ name:'Currency',exact:true }).fill('')
  await review.getByRole('textbox', { name: 'Amount', exact: true }).fill('15.5e')
  expect(await review.getByRole('button', { name: 'Confirm action', exact: true }).isDisabled()).toBe(true)
  await page.keyboard.press('Escape')
  expect(
    await workflow
      .getByRole('button', { name: 'Review transaction', exact: true })
      .evaluate(element => document.activeElement === element),
  ).toBe(true)
  await workflow.getByRole('button', { name: 'Review transaction', exact: true }).click()
  expect(await review.getByRole('textbox', { name: 'Amount', exact: true }).inputValue()).toBe('15.5e')
  await review.getByRole('textbox', { name: 'Amount', exact: true }).fill('15.5')
  await review.getByRole('textbox', { name: 'Description', exact: true }).fill('Confirmed from workflow')
  await review.getByRole('button', { name: 'Confirm action', exact: true }).click()
  await review.getByText('Review the configured fields before continuing.', { exact: true }).waitFor()
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(1)
  await review.getByRole('button', { name: 'Reload current version', exact: true }).click()
  await review.getByRole('textbox', { name: 'Currency', exact: true }).fill('USD')
  expect(await readDesignSelectLabel(review.getByRole('combobox', { name: 'Type', exact: true }))).toBe('Default: Expense')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  if (artifacts) await page.screenshot({ path: join(artifacts, 'workflow-review-light.png'), animations: 'disabled' })
  const currency = review.getByRole('textbox', { name: 'Currency', exact: true })
  await currency.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await currency.evaluate(element => document.activeElement === element)).toBe(true)
  await review.getByRole('heading', { name: 'Review workflow action', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-review-dark-390-top.png'), animations: 'disabled' })
  await review.getByRole('button', { name: 'Confirm action', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-review-dark-390.png'), animations: 'disabled' })
  const reviewed = await captureStableAria(
    page,
    '[role="dialog"][aria-label="Review workflow action"]',
    scaffold.workspaceCwd,
  )
  expect(reviewed).toContain('Confirm action')
  expect(reviewed).toContain('Currency')
  await compareOrRefreshGolden(join(EXPECTED, 'review.expected.md'), reviewed, webSnapshotMode())
  await review.getByRole('button', { name: 'Confirm action', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('completed')
  const booked = (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.find(
    value => value.description === 'Confirmed from workflow',
  )
  expect(booked).toMatchObject({ amount: 15.5, currency: 'USD' })
  if (!booked) throw new Error('The confirmed ledger receipt is missing')
  expect(
    await scaffold.ctx.trueNorthExpense.execute(
      {
        kind: 'updateTransaction',
        id: booked.id,
        expectedRevision: booked.revision,
        input: {
          description:
            'First reviewed amendment — household groceries, shared meals and travel expenses requiring explicit compensation review',
        },
      },
      brandString<ExpenseCommandId>('workflow-first-amendment'),
    ),
  ).toMatchObject({ status: 'applied' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await workflow.getByRole('button', { name: 'Review', exact: true }).click()
  await page
    .getByRole('dialog', { name: TITLE, exact: true })
    .getByRole('button', { name: 'Compensate changes', exact: true })
    .click()
  const rollback = page.getByRole('dialog', { name: 'Compensate this execution?', exact: true })
  expect(await rollback.getByRole('button', { name: 'Compensate changes', exact: true }).isDisabled()).toBe(true)
  await rollback.getByRole('checkbox').check()
  await rollback.getByRole('button', { name: 'Compensate changes', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('conflict')
  await rollback.getByRole('button', { name: 'Cancel', exact: true }).click()
  await workflow.getByRole('button', { name: /^Issues ·/ }).click()
  await workflow.getByRole('button', { name: 'Review', exact: true }).click()
  const conflict = page.getByRole('dialog', { name: 'Review a workflow conflict', exact: true })
  const decision = conflict.getByRole('button', { name: 'Apply decision', exact: true })
  expect(await decision.isDisabled()).toBe(true)
  await pickDesignOption(page, conflict.getByRole('combobox', { name: 'Apply decision', exact: true }), 'Retry with reviewed version')
  const reviewedRevision = conflict.getByRole('textbox', { name: 'Reviewed resource version', exact: true })
  expect(await reviewedRevision.inputValue()).toBe('2')
  const initialTicket = (await scaffold.ctx.trueNorthWorkflow.snapshot()).tickets.find(
    value => value.status === 'open',
  )!
  expect(
    await scaffold.ctx.trueNorthExpense.execute(
      {
        kind: 'updateTransaction',
        id: booked.id,
        expectedRevision: 2,
        input: { description: 'Second amendment arrived during conflict review' },
      },
      brandString<ExpenseCommandId>('workflow-second-amendment'),
    ),
  ).toMatchObject({ status: 'applied' })
  expect(
    await scaffold.ctx.trueNorthWorkflow.resolveConflict({
      ticketId: initialTicket.id,
      revision: initialTicket.revision,
      action: 'retryWithRevision',
      expectedRevision: '2',
    }),
  ).toMatchObject({ status: 'conflict' })
  await conflict.getByRole('status').waitFor()
  expect(await reviewedRevision.inputValue()).toBe('2')
  expect(await decision.isDisabled()).toBe(true)
  expect(
    (await scaffold.ctx.trueNorthWorkflow.snapshot()).tickets.find(value => value.id === initialTicket.id),
  ).toMatchObject({ revision: initialTicket.revision + 1, status: 'resolved', result: { actualRevision: '2' } })
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(2)
  expect(await conflict.locator('pre').textContent()).toContain('"actualRevision": "2"')
  const staleEvidence = (
    await captureStableAria(page, '[role="dialog"][aria-label="Review a workflow conflict"]', scaffold.workspaceCwd)
  ).replaceAll(booked.id, '<transaction>')
  expect(await conflict.getByRole('button', { name: 'Ask the assistant', exact: true }).isDisabled()).toBe(true)
  if (artifacts) await writeFile(join(artifacts, 'conflict-stale-assistance.aria.md'), `${staleEvidence}\n`)
  await compareOrRefreshGolden(join(EXPECTED, 'conflict-stale-assistance.expected.md'), staleEvidence, webSnapshotMode())
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-conflict-stale-light.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await conflict.getByRole('button', { name: 'Reload current version', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-conflict-stale-dark-390.png'), animations: 'disabled' })
  await decision.scrollIntoViewIfNeeded()
  const staleDecisionBounds = await decision.boundingBox()
  expect(
    staleDecisionBounds && staleDecisionBounds.x >= 0 && staleDecisionBounds.x + staleDecisionBounds.width <= 390,
  ).toBe(true)
  if (artifacts)
    await page.screenshot({
      path: join(artifacts, 'workflow-conflict-stale-dark-390-actions.png'),
      animations: 'disabled',
    })
  await conflict.getByRole('button', { name: 'Reload current version', exact: true }).click()
  expect(await readDesignSelectLabel(conflict.getByRole('combobox'))).toBe('Apply decision')
  expect(await decision.isDisabled()).toBe(true)
  await conflict.getByRole('button', { name: 'Cancel', exact: true }).click()
  await workflow.getByRole('button', { name: 'Review', exact: true }).click()
  expect(await decision.isDisabled()).toBe(true)
  await pickDesignOption(page, conflict.getByRole('combobox'), 'Retry with reviewed version')
  expect(await reviewedRevision.inputValue()).toBe('3')
  await reviewedRevision.focus()
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  expect(await reviewedRevision.evaluate(element => document.activeElement === element)).toBe(true)
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-conflict-reviewed-light.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await reviewedRevision.evaluate(element => document.activeElement === element)).toBe(true)
  await decision.scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-conflict-reviewed-dark-390.png'), animations: 'disabled' })
  await decision.click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('rolled_back')
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(1)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  const beforeReload = tripwire.warnings.length
  await page.reload()
  await openTrueNorthPlugin(page, 'Workflows')
  await workflow.getByRole('button', { name: 'Runs', exact: true }).click()
  await workflow.getByText('Compensated', { exact: true }).waitFor()
  acknowledgeReloadConnectionLoss(tripwire, beforeReload)
  await openTrueNorthPlugin(page, 'Assets')
  await page.getByRole('region', { name: 'Assets', exact: true }).getByRole('button', { name: 'Transactions', exact: true }).click()
  await expenses
    .locator('[data-expense-transaction]')
    .filter({ hasText: 'Source receipt reviewed' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete record?', exact: true })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length).toBe(0)
  await openTrueNorthPlugin(page, 'Workflows')
  await workflow.getByRole('button', { name: 'Associations', exact: true }).click()
  await workflow.getByRole('button', { name: 'Edit', exact: true }).click()
  await association.getByText('Resource no longer available', { exact: true }).waitFor()
  await association.getByRole('button', { name: 'Refresh resource', exact: true }).click()
  await association.getByText('Resource no longer available', { exact: true }).waitFor()
  expect(await association.getByRole('radio').count()).toBe(0)
  await association.getByRole('button', { name: 'Save association', exact: true }).click()
  await association.getByRole('alert').waitFor()
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).associations[0]?.revision).toBe(1)
  await association.getByRole('checkbox', { name: 'Enabled', exact: true }).uncheck()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await association.getByRole('button', { name: 'Save association', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({
      path: join(artifacts, 'workflow-association-missing-dark-390.png'),
      animations: 'disabled',
    })
  await association.getByRole('button', { name: 'Save association', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).associations[0]?.enabled).toBe(false)
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})

it('repairs an unavailable action draft and removes unsupported semantics before publishing without ledger writes', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const draft = await scaffold.ctx.trueNorthWorkflow.createDefinition({
    title: 'Repair an unavailable household action and inspect its output and compensation',
    graph: {
      schemaVersion: 1,
      start: {
        eventContributionId: brandString<WorkflowContributionId>('expense.transactionUpdated'),
        filter: { amount: 777 },
      },
      rollbackPolicy: 'confirmThenCompensate',
      nodes: [
        {
          key: 'legacy',
          kind: 'command',
          contributionId: brandString<WorkflowContributionId>('expense.retired'),
          config: { amount: 777, currency: 'USD' },
        },
      ],
      edges: [{ key: 'start-legacy', from: 'start', to: 'legacy', condition: false }],
      bindings: [
        { from: 'event.payload.amount', to: 'nodes.legacy.input.amount' },
        { from: 'nodes.gone.output', to: 'nodes.alsoGone.input' },
      ],
    },
  })
  if (draft.status !== 'updated') throw new Error(JSON.stringify(draft))
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 },
      locale: 'en-US', timezoneId: 'Asia/Shanghai', hasTouch: true }),
    tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  await openTrueNorthPlugin(page, 'Workflows')
  const workflow = page.getByRole('region', { name: 'Workflows', exact: true })
  await workflow.locator('article').filter({ has: page.getByRole('heading', { name: draft.value.title, exact: true }) })
    .getByRole('button', { name: 'Edit', exact: true }).click()
  await workflow.getByRole('button', { name: 'Publish', exact: true }).click()
  await workflow
    .getByText('This start filter cannot be published. Remove it to use an unconditional trigger.', { exact: true })
    .waitFor()
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value =>
    value.id === draft.value.id)?.currentVersion).toBeNull()
  await workflow.getByRole('button', { name: 'Remove start filter', exact: true }).click()
  await workflow.getByRole('button', { name: 'Check graph', exact: true }).click()
  await workflow.getByRole('button', { name: /^start-legacy / }).click()
  expect(await workflow.locator('[data-workflow-reference="start-legacy"]').evaluate(element =>
    element === document.activeElement)).toBe(true)
  await workflow.getByRole('button', { name: 'Remove unsupported conditions', exact: true }).click()
  await workflow
    .getByRole('region', { name: 'Steps', exact: true })
    .getByRole('button', { name: 'expense.retired', exact: true })
    .click()
  const inspector = workflow.getByRole('region', { name: 'Configure step', exact: true })
  await pickDesignOption(
    page,
    inspector.getByRole('combobox', { name: 'Action capability', exact: true }),
    'Book transaction',
  )
  expect(await inspector.getByRole('textbox', { name: 'Amount', exact: true }).count()).toBe(0)
  await workflow.getByRole('button', { name: 'Check graph', exact: true }).click()
  await workflow.getByRole('button', { name: /Choose a declared field/ }).click()
  const bindings = workflow.getByRole('region', { name: 'Input bindings', exact: true })
  await bindings.getByRole('button', { name: 'Remove binding', exact: true }).click()
  await bindings.getByText('No input bindings', { exact: true }).waitFor()
  for (const [name, value] of [
    ['Amount', '2.5'],
    ['Currency', 'CNY'],
  ] as const) {
    await inspector
      .locator(`[aria-label="${name} · Input mode"]`)
      .getByRole('button', { name: 'Fixed value', exact: true })
      .click()
    await inspector.getByRole('textbox', { name, exact: true }).fill(value)
  }
  await inspector.getByText('Compensation: Delete transaction', { exact: true }).waitFor()
  const capability = inspector.getByRole('combobox', { name: 'Action capability', exact: true })
  await capability.scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-capability-light.png'), animations: 'disabled' })
  await capability.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await capability.evaluate(element => document.activeElement === element)).toBe(true)
  await capability.scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-capability-dark-390.png'), animations: 'disabled' })
  await inspector.getByText('Outputs', { exact: true }).and(inspector.locator('summary')).click()
  await inspector.getByRole('region', { name: 'Outputs', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'workflow-output-dark-390.png'), animations: 'disabled' })
  const metadata = await captureStableAria(page, 'section[aria-label="Configure step"]', scaffold.workspaceCwd)
  expect(metadata).toContain('Transaction id')
  expect(metadata).toContain('Compensation: Delete transaction')
  if (artifacts) await writeFile(join(artifacts, 'repaired-action-current-catalog.aria.md'), `${metadata}\n`)
  await compareOrRefreshGolden(join(EXPECTED, 'repaired-action-current-catalog.expected.md'), metadata, webSnapshotMode())
  const catalogToggle = workflow.getByRole('button', { name: 'Node catalog', exact: true })
  await catalogToggle.tap()
  expect(await catalogToggle.getAttribute('aria-expanded')).toBe('false')
  await catalogToggle.tap()
  expect(await catalogToggle.getAttribute('aria-expanded')).toBe('true')
  await workflow.getByRole('button', { name: 'Canvas', exact: true }).tap()
  await workflow.getByRole('button', { name: 'Steps', exact: true }).tap()
  expect(await inspector.getByRole('textbox', { name: 'Amount', exact: true }).inputValue()).toBe('2.5')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await workflow.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect
    .poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value =>
      value.id === draft.value.id)?.currentVersion)
    .toBe(1)
  const published = (await scaffold.ctx.trueNorthWorkflow.snapshot()).definitions.find(value => value.id === draft.value.id)
  if (!published) throw new Error('The repaired household workflow is missing')
  expect(published.graph.start.filter).toBeUndefined()
  expect(published.graph.edges).toEqual([{ key: 'start-legacy', from: 'start', to: 'legacy' }])
  expect(published.graph.bindings).toEqual([])
  expect(published.graph.nodes[0]?.config).toEqual({ amount: 2.5, currency: 'CNY' })
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})

it('adds a native connection, moves a node and drops a catalog event without executing business actions', async () => {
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
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  await openTrueNorthPlugin(page, 'Workflows')
  const workflow = page.getByRole('region', { name: 'Workflows', exact: true })
  await workflow.getByRole('button', { name: 'New workflow', exact: true }).click()
  await workflow.getByRole('textbox', { name: 'Name', exact: true }).fill('Original canvas gesture acceptance')
  await pickDesignOption(page, workflow.getByRole('combobox', { name: 'Start event', exact: true }), 'Transaction updated')
  await workflow.getByRole('button', { name: 'Canvas', exact: true }).click()
  const palette = workflow.getByRole('complementary', { name: 'Node catalog', exact: true })
  await palette.getByRole('region', { name: 'Actions', exact: true }).getByRole('button', { name: /^Actions\b/u }).click()
  const paletteAction = workflow.locator('[draggable="true"]').filter({ hasText: /^Read inventory item$/ }).getByRole('button')
  await paletteAction.click()
  await paletteAction.click()
  await workflow.getByRole('button', { name: 'Fit graph', exact: true }).click()
  const start = workflow.locator('[data-cell-id="tn-workflow-start"]')
  const target = workflow.locator('[data-cell-id="tn-workflow-node:step2"]')
  await expect.poll(() => workflow.locator('[data-cell-kind="workflow-edge"] [data-edge-hit]').count()).toBe(1)
  await start.click()
  await workflow.locator('[data-control-node-id="tn-workflow-start"][data-port-id="out"]').click()
  await target.hover()
  await workflow.locator('[data-control-node-id="tn-workflow-node:step2"][data-port-id="in"]').click()
  await expect.poll(() => workflow.locator('[data-cell-kind="workflow-edge"] [data-edge-hit]').count()).toBe(2)
  await workflow.getByRole('button', { name: 'Save draft', exact: true }).click()
  const saved = () => scaffold.ctx.trueNorthWorkflow.snapshot().then(value => value.definitions.find(row => row.title === 'Original canvas gesture acceptance'))
  await expect.poll(async () => (await saved())?.graph.edges.some(edge => edge.from === 'start' && edge.to === 'step2')).toBe(true)
  await expect.poll(() => workflow.getByRole('button', { name: 'Save draft', exact: true }).isEnabled()).toBe(true)
  const before = await target.boundingBox()
  if (!before) throw new Error('The original target node is unavailable')
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 30, before.y + before.height / 2 + 40, { steps: 8 })
  await page.mouse.up()
  await workflow.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect.poll(async () => Boolean((await saved())?.graph.layout?.positions?.step2)).toBe(true)
  const canvas = workflow.getByRole('application', { name: 'Frame canvas', exact: true })
  await palette.getByRole('searchbox', { name: 'Search nodes', exact: true }).fill('travel.tripUpdated')
  await palette.locator('[draggable="true"]').filter({ hasText: /^Trip updated$/ }).dragTo(canvas, { targetPosition: { x: 240, y: 160 } })
  await expect.poll(() => readDesignSelectLabel(workflow.getByRole('combobox', { name: 'Start event', exact: true }))).toBe('Trip updated')
  await workflow.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect.poll(async () => (await saved())?.graph.start.eventContributionId).toBe('travel.tripUpdated')
  const beforeInsertion = (await saved())?.graph.layout?.positions?.step2
  const addStep = workflow.getByRole('button', { name: 'Add step after Start event', exact: true })
  await addStep.click()
  const insertion = page.getByRole('dialog', { name: 'Add step after Start event', exact: true })
  await pickDesignOption(
    page,
    insertion.getByRole('combobox', { name: 'Connection to insert into', exact: true }),
    'Start event → Read inventory item · step2',
  )
  await insertion.getByRole('searchbox', { name: 'Search nodes', exact: true }).fill('Read inventory item')
  if (artifacts) await page.screenshot({ path: join(artifacts, 'workflow-insert-light.png'), animations: 'disabled' })
  await insertion.getByRole('button', { name: 'Read inventory item', exact: true }).click()
  await insertion.waitFor({ state: 'hidden' })
  await workflow.getByRole('button', { name: 'Fit graph', exact: true }).click()
  const inserted = workflow.locator('[data-cell-id="tn-workflow-node:step3"]')
  const insertedBox = await inserted.boundingBox()
  if (!insertedBox) throw new Error('The inserted workflow node is unavailable')
  for (const original of [start, target, workflow.locator('[data-cell-id="tn-workflow-node:step1"]')]) {
    const box = await original.boundingBox()
    if (!box) throw new Error('An original workflow node is unavailable')
    const overlapX = Math.min(insertedBox.x + insertedBox.width, box.x + box.width) - Math.max(insertedBox.x, box.x)
    const overlapY = Math.min(insertedBox.y + insertedBox.height, box.y + box.height) - Math.max(insertedBox.y, box.y)
    expect(Math.min(overlapX, overlapY)).toBeLessThanOrEqual(0)
  }
  if (artifacts) await page.screenshot({ path: join(artifacts, 'workflow-inserted-light.png'), animations: 'disabled' })
  await workflow.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect.poll(async () => (await saved())?.graph.edges.map(edge => [edge.from, edge.to])).toEqual([
    ['start', 'step1'], ['start', 'step3'], ['step3', 'step2'],
  ])
  expect((await saved())?.graph.layout?.positions?.step2).toEqual(beforeInsertion)
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})
