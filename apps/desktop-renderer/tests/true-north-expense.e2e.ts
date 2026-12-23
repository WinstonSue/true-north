/** Native ledger composition: proposal authority, reviewed bill imports and budget totals. */
import { businessBrowser, businessUrl } from './device-listener.ts'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  WorkflowSourceWorkspaceRef,
  WorkflowSourceWorkspaceId,
  WorkflowWorkspaceSourceId,
  WorkflowCompositionId,
} from '@deepseek-ai/dsh-true-north-workflow/types'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { expect, it, onTestFinished } from 'vitest'
import {
  captureStableAria,
  compareOrRefreshGolden,
  launchWebScaffold,
  watchConsole,
  webSnapshotMode,
} from './scaffold.ts'
import { openTrueNorthPlugin, pickDesignOption, readDesignSelectLabel } from './true-north-support.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/true-north-expense', import.meta.url))
const NAME = 'Lunch and groceries for the household — reviewed receipt'
const QUEUE_REQUEST = {
  title: 'Queued native ledger actions',
  sources: [
    { key: 'first', suggestionId: 'expense-suggestion' },
    { key: 'second', suggestionId: 'expense-queue-source' },
  ],
  edges: [
    {
      key: 'connect-receipts',
      from: 'first',
      to: 'second',
      interactionId: 'expense.draftTransaction',
      commands: [
        {
          commandId: 'expense.createTransaction',
          input: { title: 'Queued native receipt one' },
          bindings: [
            { from: 'nodes.first.input.amount', to: 'input.amount' },
            { from: 'nodes.second.input.currency', to: 'input.currency' },
          ],
        },
        {
          commandId: 'expense.createTransaction',
          input: { title: 'Queued native receipt two', amount: 4, currency: 'USD' },
          bindings: [{ from: 'previous.output.id', to: 'input.description' }],
        },
      ],
    },
  ],
}
class ExpenseAdapter extends LlmAdapter {
  private request = 0
  firstRequest: GenerateOptions | undefined
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (this.request++ === 0) {
      this.firstRequest = options
      for (const [index, rawId] of ['expense-suggestion', 'expense-discard', 'expense-queue-source'].entries()) {
        const id = ToolCallId(rawId)
        const args = JSON.stringify({
          title:
            rawId === 'expense-suggestion'
              ? NAME
              : rawId === 'expense-discard'
                ? 'Receipt to dismiss'
                : 'Queue source receipt',
          amount: 12.3,
          transactionType: 'expense',
          category: 'dining',
          occurredAt: '2026-10-01T12:00:00+08:00',
        })
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index, id, name: 'suggest_transaction', argumentsDelta: args }
        yield {
          type: 'block-end',
          index,
          block: { type: 'tool-call', id, name: 'suggest_transaction', arguments: args },
        }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else if (this.request === 2 || this.request === 3) {
      const discovery = this.request === 2
      const name = discovery ? 'read_workflow_capabilities' : 'suggest_workflow'
      const id = ToolCallId(discovery ? 'workflow-capabilities' : 'native-ledger-queue')
      const args = JSON.stringify(discovery ? {} : QUEUE_REQUEST)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = 'Review the suggestion and choose its currency. The ledger is unchanged.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

it('preselects CNY for confirmation, imports reviewed rows once and keeps budget currencies separate', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const adapter = new ExpenseAdapter()
  scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['expense-review-test'], adapter))
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'expense-review-test', model: 'expense-review' })
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  const settled = scaffold.whenTurnSettled()
  await page
    .locator('[data-composer-input]')
    .first()
    .fill('Suggest this receipt for review; the currency is not known.')
  await page.locator('[data-composer-input]').first().press('Enter')
  await settled
  await compareOrRefreshGolden(
    join(EXPECTED, 'workflow-tools.expected.json'),
    JSON.stringify(
      adapter.firstRequest?.tools?.filter(tool =>
        ['read_workflow_capabilities', 'suggest_workflow'].includes(tool.name),
      ),
      null,
      2,
    ) + '\n',
    webSnapshotMode(),
  )
  const sourceAgent = scaffold.ctx.agents
    .list()
    .find(agent => Object.hasOwn(scaffold.ctx.trueNorthBusiness.view(agent.session).proposals, 'expense-suggestion'))
  if (!sourceAgent) throw new Error('Expected the actual suggestion owner')
  const reference: WorkflowSourceWorkspaceRef = {
    source: brandString<WorkflowWorkspaceSourceId>('business.proposal'),
    id: brandString<WorkflowSourceWorkspaceId>(JSON.stringify([sourceAgent.id, 'expense-suggestion'])),
  }
  const compositionId = brandString<WorkflowCompositionId>('expense-review-composition')
  expect(
    await scaffold.ctx.trueNorthWorkflow.composeDraft(compositionId, {
      title: 'Review this existing receipt',
      nodes: [{ key: 'receipt', workspace: reference }],
      edges: [],
    }),
  ).toMatchObject({ status: 'updated', value: { revision: 1 } })
  expect(await scaffold.ctx.trueNorthWorkflow.sourceWorkspace(reference)).toMatchObject({
    phase: 'draft',
    receipt: null,
  })
  expect((await scaffold.ctx.trueNorthWorkflow.snapshot()).plans).toEqual([])
  expect(await scaffold.ctx.trueNorthWorkflow.activateComposition(compositionId, 1, true)).toMatchObject({
    status: 'updated',
    value: { status: 'awaiting_interaction', origin: { kind: 'composition' } },
  })
  await page.locator('[data-business-proposal="expense-suggestion"]').click()
  const review = page.locator('[data-business-review="expense-suggestion"]')
  await review.waitFor()
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect(await readDesignSelectLabel(review.getByRole('combobox',{ name:'Currency',exact:true }))).toContain('CNY')
  const currencyReview = await captureStableAria(page, '[data-business-review="expense-suggestion"]', scaffold.workspaceCwd)
  if (artifacts) await writeFile(join(artifacts, 'currency-required-custom-category.aria.md'), `${currencyReview}\n`)
  await compareOrRefreshGolden(join(EXPECTED, 'currency-required-custom-category.expected.md'), currencyReview, webSnapshotMode())
  const category = review.getByRole('combobox', { name: 'Category', exact: true })
  expect(await category.evaluate(element => element.tagName)).toBe('INPUT')
  expect(await category.inputValue()).toBe('dining')
  await category.fill('Reviewed custom category')
  expect(await category.inputValue()).toBe('Reviewed custom category')
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  await category.fill('dining')
  await pickDesignOption(page, review.getByRole('combobox', { name: /^Currency/ }), 'US Dollar (USD)')
  await review.getByRole('spinbutton', { name: 'Amount', exact: true }).fill('15.5')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await review.getByRole('button', { name: 'Confirm and apply', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts) await page.screenshot({ path: join(artifacts, 'expense-review-dark-390.png'), animations: 'disabled' })
  await review.getByRole('button', { name: 'Confirm and apply', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length).toBe(1)
  await expect
    .poll(async () => (await scaffold.ctx.trueNorthWorkflow.sourceWorkspace(reference))?.phase)
    .toBe('applied')
  expect(await scaffold.ctx.trueNorthWorkflow.sourceWorkspace(reference)).toMatchObject({
    input: { amount: 15.5, currency: 'USD' },
    receipt: { output: { name: NAME } },
  })
  const workflow = page.getByRole('region', { name: 'Workflows', exact: true })
  await workflow.waitFor({ state: 'visible' })
  await expect.poll(() => workflow.getByRole('button', { name: /^Issues(?: · \d+)?$/u }).getAttribute('aria-pressed')).toBe('true')
  await review.waitFor({ state: 'hidden' })
  if (artifacts) await page.screenshot({ path: join(artifacts, 'expense-confirmation-pending-handoff.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(async () => (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('completed')
  await openTrueNorthPlugin(page, 'Workflows')
  await workflow.getByRole('button', { name: 'Runs', exact: true }).click()
  await workflow.getByRole('heading', { name: 'Review this existing receipt', exact: true }).waitFor()
  if (artifacts) await page.screenshot({ path: join(artifacts, 'composition-run-light.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await workflow.getByRole('button', { name: 'Review', exact: true }).click()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'composition-source-dark-390.png'), animations: 'disabled' })
  const run = page.getByRole('dialog', { name: 'Review this existing receipt', exact: true })
  await run.getByRole('heading', { name: NAME, exact: true }).waitFor()
  await run.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Open workbench', exact: true }).click()
  await review.getByRole('button', { name: 'View saved record', exact: true }).click()
  const savedRecord = page.getByRole('article', { name: NAME, exact: true })
  await savedRecord.getByRole('button', { name: 'Edit transaction', exact: true }).click()
  const savedEditor = page.getByRole('dialog', { name: 'Edit transaction', exact: true })
  expect(await savedEditor.getByRole('textbox', { name: 'Description', exact: true }).inputValue()).toBe(NAME)
  await savedEditor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Collapse workbench', exact: true }).click()
  const discarded = scaffold.ctx.trueNorthBusiness.view(sourceAgent.session).proposals['expense-discard']
  if (!discarded) throw new Error('Expected a second actual suggestion')
  const discardedComposition = brandString<WorkflowCompositionId>('dismissed-expense-composition')
  const discardedReference = {
    ...reference,
    id: brandString<WorkflowSourceWorkspaceId>(JSON.stringify([sourceAgent.id, discarded.id])),
  }
  await scaffold.ctx.trueNorthWorkflow.composeDraft(discardedComposition, {
    title: 'Discarded receipt workflow',
    nodes: [{ key: 'receipt', workspace: discardedReference }],
    edges: [],
  })
  await scaffold.ctx.trueNorthWorkflow.activateComposition(discardedComposition, 1, true)
  await scaffold.ctx.trueNorthBusiness.dismiss(sourceAgent, discarded)
  await expect
    .poll(
      async () =>
        (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans.find(
          plan => plan.origin.kind === 'composition' && plan.origin.compositionId === discardedComposition,
        )?.status,
    )
    .toBe('partial')
  await workflow
    .locator('article')
    .filter({ hasText: 'Discarded receipt workflow' })
    .getByRole('button', { name: 'Review', exact: true })
    .click()
  const dismissedRun = page.getByRole('dialog', { name: 'Discarded receipt workflow', exact: true })
  await dismissedRun.getByRole('heading', { name: 'Receipt to dismiss', exact: true }).waitFor()
  await dismissedRun
    .getByRole('alert')
    .filter({ hasText: 'The source suggestion was dismissed. Review the composition before starting another run.' })
    .waitFor()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'composition-dismissed-dark-390.png'), animations: 'disabled' })
  await compareOrRefreshGolden(
    join(EXPECTED, 'composition-dismissed.expected.md'),
    await captureStableAria(page, '[role="dialog"] [role="alert"]', scaffold.workspaceCwd),
    webSnapshotMode(),
  )
  await dismissedRun.getByRole('button', { name: 'Close', exact: true }).click()

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await openTrueNorthPlugin(page, 'Assets')
  await page.getByRole('region', { name: 'Assets', exact: true }).getByRole('button', { name: 'Transactions', exact: true }).click()
  const ledger = page.getByRole('region', { name: 'Assets', exact: true })
  await ledger.getByRole('heading', { name: NAME, exact: true }).waitFor()
  await ledger.getByRole('button', { name: 'Import bills', exact: true }).click()
  const modal = page.getByRole('region', { name: 'Import bills', exact: true })
  const csv = [
    '交易时间,交易类型,交易对方,商品说明,收/支,金额(元),当前状态,交易订单号',
    '2026-10-01 12:00:00,餐饮,Shop,Statement lunch,支出,12.30,交易成功,2026100100000000001',
    '2026-10-01 12:00:00,退款,Shop,Refund review,收入,5.00,退款成功,2026100100000000002',
  ].join('\n')
  await modal
    .locator('input[type=file]')
    .setInputFiles({ name: 'personal-statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await modal.getByRole('button', { name: 'Preview bill', exact: true }).click()
  await expect.poll(() => modal.locator('[data-bill-row]').count()).toBe(2)
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(1)
  const refund = modal.locator('[data-bill-row]').filter({ hasText: 'Refund review' })
  await refund.getByRole('button').click()
  const detail = modal.locator('[data-bill-detail]')
  expect(await readDesignSelectLabel(detail.getByRole('combobox', { name: 'Type', exact: true }))).toBe('Choose after review')
  await pickDesignOption(page, detail.getByRole('combobox', { name: 'Type', exact: true }), 'Income')
  await pickDesignOption(page, detail.getByRole('combobox', { name: 'Category', exact: true }), 'Other income')
  await page.locator('.sue-select-dropdown:not(.sue-select-dropdown-hidden)').last().waitFor({ state: 'hidden' })
  await refund.getByRole('checkbox').check()
  if (artifacts) await page.screenshot({ path: join(artifacts, 'expense-import-light.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const importAction = modal.getByRole('button', { name: 'Import selected rows', exact: true })
  await importAction.scrollIntoViewIfNeeded()
  const actionBounds = await importAction.boundingBox()
  expect(actionBounds && actionBounds.y >= 0 && actionBounds.y + actionBounds.height <= 844).toBe(true)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'expense-import-dark-390.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  await modal.getByRole('button', { name: 'Back to assets', exact: true }).click()
  await page.getByRole('button', { name: 'Keep reviewing', exact: true }).click()
  expect(await refund.getByRole('checkbox').isChecked()).toBe(true)
  await modal.getByRole('button', { name: 'Change file', exact: true }).click()
  await modal.locator('input[type=file]').setInputFiles({ name: 'replacement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await modal.getByRole('button', { name: 'Preview bill', exact: true }).click()
  await page.getByRole('dialog', { name: 'Replace preview' }).waitFor()
  await page.keyboard.press('Escape')
  await modal.getByRole('button', { name: 'Keep reviewing', exact: true }).click()
  expect(await refund.getByRole('checkbox').isChecked()).toBe(true)
  await modal.getByRole('button', { name: 'Import selected rows', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length).toBe(3)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await ledger.getByText('Imported 2; skipped 0', { exact: true }).waitFor()
  await ledger.getByRole('button', { name: 'Import bills', exact: true }).click()
  await modal
    .locator('input[type=file]')
    .setInputFiles({ name: 'personal-statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await modal.getByRole('button', { name: 'Preview bill', exact: true }).click()
  await expect.poll(() => modal.locator('[data-bill-row]').count()).toBe(2)
  expect(await modal.getByRole('checkbox').evaluateAll(rows => rows.every(row => row.matches(':disabled')))).toBe(
    true,
  )
  await page.keyboard.press('Escape')
  expect(await modal.isVisible()).toBe(true)
  await modal.getByRole('button', { name: 'Back to assets', exact: true }).click()
  await page.getByRole('button', { name: 'Discard preview', exact: true }).click()
  await ledger.getByRole('button', { name: 'Budgets', exact: true }).click()
  await ledger.getByRole('button', { name: 'Add budget', exact: true }).click()
  const budget = page.getByRole('dialog', { name: 'Add budget', exact: true })
  await pickDesignOption(page, budget.getByRole('combobox', { name: 'Category', exact: true }), 'Dining')
  await budget.getByRole('spinbutton', { name: 'Amount', exact: true }).fill('10')
  const budgetStart = budget.getByLabel('Start date', { exact: true })
  await budgetStart.click()
  await budgetStart.fill('2026-10-01')
  await budgetStart.press('Tab')
  await budget.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).budgets[0]?.spent).toBe(12.3)
  const exceeded = ledger.locator('[data-expense-budget]').getByText('Over budget', { exact: true })
  await expect.poll(() => exceeded.getAttribute('data-tone')).toBe('danger')
  await ledger.getByRole('button', { name: 'Statistics', exact: true }).click()
  await ledger.locator('[data-over-budget="true"]').getByText('123.0% used · Over budget', { exact: true }).waitFor()
  const budgetOverview = await captureStableAria(page, '[data-expense-overview]', scaffold.workspaceCwd)
  if (artifacts) await writeFile(join(artifacts, 'totals-budget-period.aria.md'), `${budgetOverview}\n`)
  await compareOrRefreshGolden(
    join(EXPECTED, 'totals-budget-period.expected.md'),
    budgetOverview,
    webSnapshotMode(),
  )
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).totals).toEqual([
    { currency: 'CNY', income: 5, expense: 12.3, net: -7.3 },
    { currency: 'USD', income: 0, expense: 15.5, net: -15.5 },
  ])
  if (artifacts) {
    await page.screenshot({ path: join(artifacts, 'expense-overview-light.png'), animations: 'disabled' })
    const tools = adapter.firstRequest?.tools ?? []
    const before = tools.filter(tool => !['read_expenses', 'suggest_transaction'].includes(tool.name))
    const estimate = (value: typeof tools): number =>
      value.length ? Math.ceil(JSON.stringify(value).length / 4) + 4 : 0
    const beforeWorkflow = tools.filter(
      tool => !['read_workflow_capabilities', 'suggest_workflow'].includes(tool.name),
    )
    await writeFile(
      join(artifacts, 'workflow-tool-cost.json'),
      JSON.stringify(
        {
          metric: 'DSH four-character heuristic for first-turn tool schemas',
          before: estimate(beforeWorkflow),
          after: estimate(tools),
          added: estimate(tools) - estimate(beforeWorkflow),
          addedToolCount: tools.length - beforeWorkflow.length,
        },
        null,
        2,
      ) + '\n',
    )
    await writeFile(
      join(artifacts, 'expense-tool-cost.json'),
      JSON.stringify(
        {
          metric: 'DSH four-character heuristic for first-turn tool schemas',
          before: estimate(before),
          after: estimate(tools),
          added: estimate(tools) - estimate(before),
          addedToolCount: tools.length - before.length,
        },
        null,
        2,
      ) + '\n',
    )
  }
  await page.reload()
  await openTrueNorthPlugin(page, 'Assets')
  await page.getByRole('region', { name: 'Assets', exact: true }).getByRole('button', { name: 'Transactions', exact: true }).click()
  await ledger.getByRole('heading', { name: NAME, exact: true }).waitFor()
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(3)
  await ledger.locator('[data-expense-transaction]').filter({ hasText: NAME }).getByRole('checkbox').check()
  await ledger.getByRole('button', { name: 'Assign currency', exact: true }).click()
  const assignment = page.getByRole('dialog', { name: 'Assign currency', exact: true })
  await pickDesignOption(page,assignment.getByRole('combobox',{ name:/^Currency/ }),'Euro (EUR)')
  await assignment.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(
      async () =>
        (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.find(row => row.description === NAME)
          ?.currency,
    )
    .toBe('EUR')
  await assignment.waitFor({ state:'hidden' })
  await ledger.getByRole('button', { name: 'Add transaction', exact: true }).click()
  const manual = page.getByRole('dialog', { name: 'Add transaction', exact: true })
  await pickDesignOption(page, manual.getByRole('combobox', { name: 'Type', exact: true }), 'Income')
  await manual.getByRole('spinbutton', { name: 'Amount', exact: true }).fill('50')
  await manual.getByRole('textbox', { name: 'Description', exact: true }).fill('Manual income')
  await manual.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length).toBe(4)
  await ledger
    .locator('[data-expense-transaction]')
    .filter({ hasText: 'Manual income' })
    .getByRole('button', { name: 'Edit', exact: true })
    .click()
  const editing = page.getByRole('dialog', { name: 'Edit transaction', exact: true })
  await editing.getByRole('textbox', { name: 'Description', exact: true }).fill('Manual income corrected')
  await editing.getByRole('button', { name: 'Save', exact: true }).click()
  await editing.waitFor({ state:'hidden' })
  await ledger.getByRole('heading', { name: 'Manual income corrected', exact: true }).waitFor()
  await ledger
    .locator('[data-expense-transaction]')
    .filter({ hasText: 'Manual income corrected' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete record?', exact: true })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length).toBe(3)
  await ledger.getByRole('button', { name: 'Budgets', exact: true }).click()
  await ledger.locator('[data-expense-budget]').getByRole('button', { name: 'Edit', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Edit budget', exact: true })
    .getByRole('spinbutton', { name: 'Amount', exact: true })
    .fill('200')
  await page
    .getByRole('dialog', { name: 'Edit budget', exact: true })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).budgets[0]?.amount).toBe(200)
  await ledger.locator('[data-expense-budget]').filter({ hasText: /200\.00/u }).getByRole('button', { name: 'Delete', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Delete record?', exact: true })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).budgets.length).toBe(0)
  const queueSource = scaffold.ctx.trueNorthBusiness.view(sourceAgent.session).proposals['expense-queue-source']
  if (!queueSource) throw new Error('Expected the second independent queue source')
  await scaffold.ctx.trueNorthBusiness.confirm(sourceAgent, queueSource, {
    ...queueSource.input,
    amount: 2,
    currency: 'USD',
  })
  const beforeQueue = (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length
  const drafted = (await scaffold.ctx.trueNorthWorkflow.snapshot()).compositions.find(
    value => value.title === QUEUE_REQUEST.title,
  )
  if (!drafted) throw new Error('Expected an actual model-authored one-off draft')
  expect(drafted.revision).toBe(1)
  expect(
    (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans.filter(
      value => value.origin.kind === 'composition' && value.origin.compositionId === drafted.id,
    ),
  ).toEqual([])
  await openTrueNorthPlugin(page, 'Workflows')
  await workflow.getByRole('button', { name: 'One-off drafts', exact: true }).click()
  await workflow
    .locator('article')
    .filter({ hasText: QUEUE_REQUEST.title })
    .getByRole('button', { name: 'Review', exact: true })
    .click()
  const compositionReview = page.getByRole('dialog', { name: 'Review one-off workflow', exact: true })
  await compositionReview.getByRole('heading', { name: NAME, exact: true }).waitFor()
  await compositionReview.getByRole('heading', { name: 'Queue source receipt', exact: true }).waitFor()
  await compositionReview.getByRole('textbox', { name: 'Amount', exact: true }).nth(1).fill('6')
  expect(await compositionReview.getByRole('button', { name: 'Approve and start', exact: true }).isDisabled()).toBe(
    true,
  )
  await compositionReview.getByRole('button', { name: 'Save draft', exact: true }).click()
  await compositionReview.getByText('Version 2', { exact: true }).waitFor()
  await expect.poll(() => compositionReview.getByRole('checkbox').isEnabled()).toBe(true)
  await expect.poll(() => compositionReview.getByText('Source applied', { exact: true }).count()).toBe(2)
  await compareOrRefreshGolden(
    join(EXPECTED, 'composition-review.expected.md'),
    await captureStableAria(page, '[data-composition-review]', scaffold.workspaceCwd),
    webSnapshotMode(),
  )
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(beforeQueue)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await compositionReview.getByText('Version 2', { exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'composition-draft-dark-390.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  if (artifacts) await page.screenshot({ path: join(artifacts, 'composition-draft-light.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await compositionReview.getByRole('checkbox').check()
  await compositionReview.getByRole('button', { name: 'Approve and start', exact: true }).scrollIntoViewIfNeeded()
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'composition-approval-dark-390.png'), animations: 'disabled' })
  await compositionReview.getByRole('button', { name: 'Approve and start', exact: true }).click()
  const queueRun = page.getByRole('dialog', { name: QUEUE_REQUEST.title, exact: true })
  await queueRun.waitFor()
  const plan = (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans.find(
    value => value.origin.kind === 'composition' && value.origin.compositionId === drafted.id,
  )
  if (!plan) throw new Error('Expected a human-approved one-off run')
  const activatedQueue = { value: plan }
  expect(plan.status).toBe('awaiting_interaction')
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(beforeQueue)
  await queueRun.getByRole('button', { name: 'Close', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await workflow.getByRole('button', { name: 'Review transaction', exact: true }).click()
  const queueReview = page.getByRole('dialog', { name: 'Review workflow action', exact: true })
  expect(await queueReview.getByRole('textbox', { name: 'Amount', exact: true }).inputValue()).toBe('15.5')
  await queueReview.getByRole('textbox', { name: 'Amount', exact: true }).fill('3')
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'composition-queue-review-light.png'), animations: 'disabled' })
  await queueReview.getByRole('button', { name: 'Confirm action', exact: true }).click()
  await expect
    .poll(
      async () =>
        (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans.find(plan => plan.id === activatedQueue.value.id)
          ?.status,
    )
    .toBe('completed')
  const afterQueue = (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions
  const firstQueued = afterQueue.find(row => row.description === 'Queued native receipt one')
  expect(firstQueued).toMatchObject({ amount: 3, currency: 'USD' })
  expect(afterQueue.find(row => row.description.startsWith('Queued native receipt two'))?.description).toContain(
    firstQueued!.id,
  )
  expect(afterQueue.find(row => row.description.startsWith('Queued native receipt two'))?.amount).toBe(6)
  await scaffold.ctx.trueNorthWorkflow.activateComposition(drafted.id, 2, true)
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(beforeQueue + 2)
  await workflow
    .locator('article')
    .filter({ hasText: 'Queued native ledger actions' })
    .getByRole('button', { name: 'Review', exact: true })
    .click()
  const completedQueue = page.getByRole('dialog', { name: 'Queued native ledger actions', exact: true })
  expect(await completedQueue.getByRole('heading', { name: 'Book transaction', exact: true }).count()).toBe(2)
  if (artifacts)
    await page.screenshot({ path: join(artifacts, 'composition-queue-completed-light.png'), animations: 'disabled' })
  await completedQueue.getByRole('button', { name: 'Compensate changes', exact: true }).click()
  const queueRollback = page.getByRole('dialog', { name: 'Compensate this execution?', exact: true })
  await queueRollback.getByRole('checkbox').check()
  await queueRollback.getByRole('button', { name: 'Compensate changes', exact: true }).click()
  await expect
    .poll(
      async () =>
        (await scaffold.ctx.trueNorthWorkflow.snapshot()).plans.find(plan => plan.id === activatedQueue.value.id)
          ?.status,
    )
    .toBe('rolled_back')
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(beforeQueue)
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
})

it('creates and reconciles a cash balance independently of spending', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  page.setDefaultTimeout(10000)
  await openTrueNorthPlugin(page, 'Assets')
  const ledger = page.getByRole('region', { name: 'Assets', exact: true })
  await ledger.getByRole('button', { name:'Rules', exact:true }).click()
  const transit = ledger.getByRole('article').filter({ hasText:'公共交通充值' })
  await transit.waitFor()
  if(artifacts)await page.screenshot({ path:join(artifacts,'rules-light.png'),animations:'disabled' })
  await page.setViewportSize({ width:390,height:844 })
  await page.emulateMedia({ colorScheme:'dark' })
  await transit.getByRole('button',{ name:'Edit',exact:true }).click()
  await ledger.getByLabel('Rule name').fill('Transit card')
  if(artifacts)await page.screenshot({ path:join(artifacts,'rules-editor-dark.png'),animations:'disabled' })
  await ledger.getByRole('button',{ name:'Save',exact:true }).click()
  await ledger.getByText('Transit card',{ exact:true }).waitFor()
  await page.setViewportSize({ width:1280,height:900 })
  await page.emulateMedia({ colorScheme:'light' })
  await ledger.getByRole('button',{ name:'Assets',exact:true }).first().click()
  await ledger.getByRole('button', { name: 'Add account' }).click()
  const account = page.getByRole('dialog', { name: 'Add account' })
  await account.getByLabel('Account name').fill('Everyday card')
  await account.getByLabel('Opening balance').fill('120')
  await account.getByRole('button', { name: 'Save' }).click()
  await ledger.getByText('Everyday card', { exact:true }).waitFor()
  await ledger.getByRole('button', { name:'Reconcile' }).click()
  const reconcile = page.getByRole('dialog', { name:'Reconcile' })
  await reconcile.getByLabel('Actual balance').fill('105.30')
  await reconcile.getByRole('button',{ name:'Save' }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).assets?.funds[0]?.balance).toBe(105.3)
  for (const width of [1920, 1440, 1280, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(async () => {
      const [fund, journal] = await Promise.all([
        ledger.getByText('Everyday card', { exact: true }).first().boundingBox(),
        ledger.getByText('Account activity', { exact: true }).boundingBox(),
      ])
      if (!fund || !journal || journal.x + journal.width > width) return false
      return width >= 1280 ? journal.x >= fund.x + fund.width : journal.y > fund.y
    }).toBe(true)
    if (artifacts) await page.screenshot({ path:join(artifacts,`assets-${width}.png`),animations:'disabled' })
  }
  await page.setViewportSize({ width:1280,height:900 })
  if (artifacts) await page.screenshot({ path:join(artifacts,'assets-light.png'),animations:'disabled' })
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).totals).toEqual([])
  await page.setViewportSize({ width:390,height:844 })
  await page.emulateMedia({ colorScheme:'dark' })
  await ledger.getByRole('button',{ name:'Add account' }).click()
  await pickDesignOption(page,account.getByRole('combobox',{ name:'Account type' }),'Credit card or Huabei')
  await account.getByLabel('Account name').fill('Huabei')
  await account.getByLabel('Amount owed').fill('20')
  await account.getByRole('button',{ name:'Save' }).click()
  await ledger.getByText(/CNY · Net assets/).waitFor()
  await ledger.getByRole('button',{ name:'Repay',exact:true }).click()
  const repayment=page.getByRole('dialog',{ name:'Repay',exact:true })
  expect(await repayment.getByLabel('Amount',{ exact:true }).inputValue()).toBe('20')
  await repayment.getByLabel('Amount',{ exact:true }).fill('5')
  await repayment.getByRole('button',{ name:'Save' }).click()
  await expect.poll(async()=>(await scaffold.ctx.trueNorthExpense.snapshot({})).assets?.totals[0]).toMatchObject({
    balance: 85.3, assets: 100.3, debt: 15,
  })
  await repayment.waitFor({ state:'hidden' })
  if (artifacts) await page.screenshot({ path:join(artifacts,'credit-dark.png'),animations:'disabled' })
  await ledger.getByRole('button',{ name:'Hide balances' }).click()
  expect(await ledger.getByText(/85\.30|100\.30|15\.00/u).count()).toBe(0)
  expect(await ledger.getByText(/105\.30/u).count()).toBe(0)
  if (artifacts) await page.screenshot({ path:join(artifacts,'assets-dark.png'),animations:'disabled' })
  await ledger.getByRole('button',{ name:'Import bills' }).click()
  const dialog=page.getByRole('region',{ name:'Import bills' })
  const file = ['交易时间,交易分类,交易对方,商品说明,收/支,金额(元),收/付款方式,交易状态,交易订单号',
    '2024-12-31 19:28:58,投资理财,余额宝,余额宝-单次转入,不计收支,10000,浦发银行储蓄卡(4687),交易成功,transfer-1'].join('\n')
  await dialog.locator('input[type=file]').setInputFiles({ name:'savings.csv',mimeType:'text/csv',buffer:Buffer.from(file) })
  await dialog.getByRole('button',{ name:'Preview bill' }).click()
  const transfer=dialog.locator('[data-bill-row]')
  await transfer.getByText(/浦发银行储蓄卡.*→ 余额宝/).waitFor()
  expect(await transfer.getByRole('checkbox').isChecked()).toBe(true)
  expect(await transfer.getByRole('combobox',{ name:'Category' }).count()).toBe(0)
  await transfer.scrollIntoViewIfNeeded()
  if (artifacts) await page.screenshot({ path:join(artifacts,'savings-dark.png'),animations:'disabled' })
  await page.setViewportSize({ width:1280,height:900 })
  await page.emulateMedia({ colorScheme:'light' })
  if (artifacts) await page.screenshot({ path:join(artifacts,'savings-light.png'),animations:'disabled' })
  await dialog.getByRole('button',{ name:'Create accounts and import' }).click()
  await expect.poll(async()=>(await scaffold.ctx.trueNorthExpense.snapshot({})).assets?.funds.filter(f=>f.pending).length).toBe(2)
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).totals).toEqual([])
  await dialog.waitFor({ state:'hidden' })
  await ledger.getByRole('button',{ name:'Import bills' }).click()
  const next=[file.split('\n')[0],
    '2024-12-31 02:40:14,投资理财,多基金_广发,余额宝-2024.12.30-收益发放,不计收支,0.84,余额宝,已到账,income-1',
    '2024-12-30 09:27:20,交通出行,杭州市民卡,杭州公共交通一码通充值,支出,100,余额宝,交易成功,transit-1'].join('\n')
  await dialog.locator('input[type=file]').setInputFiles({ name:'transit.csv',mimeType:'text/csv',buffer:Buffer.from(next) })
  await dialog.getByRole('button',{ name:'Preview bill' }).click()
  const card=dialog.locator('[data-bill-row]').filter({ hasText:'杭州市民卡' })
  await card.getByRole('button').click()
  await dialog.getByRole('button',{ name:'Transit card',exact:true }).waitFor()
  expect(await card.getByRole('checkbox').isChecked()).toBe(true)
  const investment=dialog.locator('[data-bill-row]').filter({ hasText:'收益发放' })
  expect(await investment.getByRole('checkbox').isChecked()).toBe(true)
  if(artifacts)await page.screenshot({ path:join(artifacts,'rules-preview.png'),animations:'disabled' })
  await dialog.getByRole('button',{ name:'Save as rule' }).click()
  const ruleDialog=page.getByRole('dialog',{ name:'Rules',exact:true })
  await ruleDialog.getByLabel('Rule name').fill('City transit')
  await ruleDialog.getByRole('button',{ name:'Test rule' }).click()
  await ruleDialog.getByText(/Matches in this preview · 1/).waitFor()
  await ruleDialog.getByRole('button',{ name:'Save',exact:true }).click()
  await dialog.getByRole('button',{ name:'City transit',exact:true }).waitFor()
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  await dialog.getByRole('button',{ name:'Import selected rows' }).click()
  await expect.poll(async()=>(await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.length).toBe(2)
  await dialog.waitFor({ state:'hidden' })
  await ledger.getByRole('button',{ name:'Import bills' }).click()
  const illustration=[file.split('\n')[0],
    '2024-12-28 01:18:09,投资理财,余额宝,余额宝-自动转入,不计收支,88,账户余额,交易成功,sweep',
    '2024-12-27 10:41:53,转账红包,钉钉红包,钉钉红包提现,收入,88,-,交易成功,ding',
    '2024-12-22 11:19:57,退款,上海盒马网络科技有限公司,退款-饮用水,不计收支,0.05,花呗,退款成功,12345678901234567890*REFUND_P1',
    '2024-12-22 10:19:57,日用,杭州盒马,饮用水,支出,12,花呗,交易成功,12345678901234567890'].join('\n')
  await dialog.locator('input[type=file]').setInputFiles({ name:'example.csv',mimeType:'text/csv',buffer:Buffer.from(illustration) })
  await dialog.getByRole('button',{ name:'Preview bill' }).click()
  const illustrated=dialog.locator('[data-bill-row]')
  await illustrated.first().getByText(/支付宝余额.*→ 余额宝/).first().waitFor()
  expect(await illustrated.count()).toBe(4)
  for(const r of await illustrated.all())expect(await r.getByRole('checkbox').isChecked()).toBe(true)
  if(artifacts)await page.screenshot({ path:join(artifacts,'identified.png'),animations:'disabled' })
  await illustrated.last().getByRole('checkbox').uncheck()
  await illustrated.nth(2).getByText(/Select the original expense too/).waitFor()
  expect(await dialog.getByRole('button',{ name:'Create accounts and import' }).isDisabled()).toBe(true)
  await illustrated.nth(2).getByRole('button').click()
  await dialog.getByRole('button',{ name:'原路退款',exact:true }).click()
  const toggle=ruleDialog.getByRole('checkbox',{ name:/Ignore fully refunded/ })
  await toggle.scrollIntoViewIfNeeded()
  expect(await toggle.isChecked()).toBe(true)
  expect(await ruleDialog.getByLabel(/Names for the same refund merchant/).inputValue()).toContain('杭州盒马')
  if(artifacts)await page.screenshot({ path:join(artifacts,'refund.png'),animations:'disabled' })
  await ruleDialog.getByRole('button',{ name:'Cancel',exact:true }).click()
  await illustrated.nth(1).getByRole('button').click()
  await dialog.getByRole('button',{ name:'钉钉红包提现',exact:true }).click()
  await ruleDialog.getByLabel(/Transfer from a tracked account/).scrollIntoViewIfNeeded()
  if(artifacts)await page.screenshot({ path:join(artifacts,'withdrawal.png'),animations:'disabled' })
  expect(tripwire.pageErrors).toEqual([])
})

it('distinguishes spending and income across account activity, transactions and statistics', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const service = scaffold.ctx.trueNorthExpense
  const opened = await service.execute({
    kind: 'openFund',
    details: { name: 'Card', kind: 'bank', method: 'card', position: 0, institution: '', maturity: '', note: '' },
    currency: 'CNY', opening: 1000, since: '2024-01-01T00:00:00Z',
  }, brandString<ExpenseCommandId>('journal-card'))
  expect(opened.status).toBe('applied')
  const accountId = (await service.snapshot({})).assets!.funds[0]!.id
  for (const [type, category, amount] of [['expense', 'dining', 242.59], ['income', 'other_income', 0.84]] as const) {
    const result = await service.execute({
      kind: 'createTransaction', input: { accountId, type, category, amount, currency: 'CNY', description: category },
    }, brandString<ExpenseCommandId>(type))
    expect(result.status).toBe('applied')
  }
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor()
  await openTrueNorthPlugin(page, 'Assets')
  const ledger = page.getByRole('region', { name: 'Assets', exact: true })
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  for (const tab of ['Assets', 'Transactions', 'Statistics']) {
    await ledger.getByRole('button', { name: tab, exact: true }).click()
    const amounts = tab === 'Statistics' ? ledger.locator('[data-expense-overview] dd') : ledger.locator('span[data-type]')
    const expense = amounts.filter({ hasText: '242.59' }).first()
    const income = amounts.filter({ hasText: '0.84' }).first()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      const rgb = (node: HTMLElement | SVGElement) => getComputedStyle(node).color.match(/\d+/g)!.map(Number)
      await expect.poll(async () => {
        const [red, green] = await expense.evaluate(rgb)
        return red! > green!
      }).toBe(true)
      const [red, green] = await income.evaluate(rgb)
      expect(green!).toBeGreaterThan(red!)
      if (artifacts) await page.screenshot({ path: join(artifacts, `journal-${tab}-${colorScheme}.png`), animations: 'disabled' })
    }
    if (tab === 'Assets') {
      await ledger.getByRole('button', { name: 'Hide balances' }).click()
      expect(await amounts.count()).toBe(0)
    }
  }
  const trend = ledger.getByRole('table', { name: /Monthly income and spending.*CNY/ })
  expect(await trend.getByRole('columnheader').allTextContents()).toEqual(['Month', 'Income', 'Expense', 'Net'])
  expect(await trend.getByRole('cell').allTextContents()).toEqual(['0.84', '242.59', '-241.75'])
  const more = ledger.getByRole('button', { name: /More filters/ })
  const tags = ledger.getByRole('textbox', { name: 'Tags', exact: true })
  expect(await tags.count()).toBe(0)
  await more.click()
  await tags.fill('travel')
  await more.click()
  expect(await more.textContent()).toContain('(1)')
  await more.click()
  expect(await tags.inputValue()).toBe('travel')
  await ledger.getByRole('button', { name: 'Rules', exact: true }).click()
  await ledger.getByRole('tab', { name: 'Account matching' }).click()
  await page.keyboard.press('ArrowRight')
  expect(await ledger.getByRole('tab', { name: 'Import preferences' }).getAttribute('aria-selected')).toBe('true')
  const save = ledger.getByRole('tabpanel').getByRole('button', { name: 'Save', exact: true })
  expect(await save.evaluate(node => node.clientWidth < node.parentElement!.clientWidth / 2)).toBe(true)
})
