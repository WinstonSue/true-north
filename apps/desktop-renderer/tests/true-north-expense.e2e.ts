/** Native ledger composition: proposal authority, reviewed bill imports and budget totals. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-true-north-expense'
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
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import {
  captureStableAria,
  compareOrRefreshGolden,
  launchWebScaffold,
  watchConsole,
  webSnapshotMode,
} from './scaffold.ts'
import { openTrueNorthPlugin, pickDesignOption, readDesignSelectLabel } from './true-north-support.ts'
import { connectFreshWorkspace, newEnglishPage, REPO_ROOT } from './support.ts'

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

it('requires explicit currency, imports reviewed rows once and keeps budget currencies separate', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const adapter = new ExpenseAdapter()
  scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['expense-review-test'], adapter))
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'expense-review-test', model: 'expense-review' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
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
  await review.getByRole('button', { name: 'Confirm and apply', exact: true }).click()
  await review.getByText('Choose currency', { exact: true }).waitFor()
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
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
  await review.getByRole('combobox', { name: /^Currency/ }).fill('USD')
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
  await openTrueNorthPlugin(page, 'Expenses')
  const ledger = page.getByRole('region', { name: 'Expenses', exact: true })
  await ledger.getByRole('heading', { name: NAME, exact: true }).waitFor()
  await ledger.getByRole('button', { name: 'Import bills', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Import bills', exact: true })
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
  expect(await readDesignSelectLabel(refund.getByRole('combobox', { name: 'Type', exact: true }))).toBe('Choose after review')
  await pickDesignOption(page, refund.getByRole('combobox', { name: 'Type', exact: true }), 'Income')
  await pickDesignOption(page, refund.getByRole('combobox', { name: 'Category', exact: true }), 'Other income')
  await refund.getByRole('checkbox').check()
  if (artifacts) await page.screenshot({ path: join(artifacts, 'expense-import-light.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const importAction = modal.getByRole('button', { name: 'Import selected rows', exact: true })
  await importAction.scrollIntoViewIfNeeded()
  const actionBounds = await importAction.boundingBox()
  expect(actionBounds && actionBounds.y >= 0 && actionBounds.y + actionBounds.height <= 844).toBe(true)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'expense-import-dark-390.png'), animations: 'disabled' })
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
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click()
  await ledger.getByRole('button', { name: 'Budgets', exact: true }).click()
  await ledger.getByRole('button', { name: 'Add budget', exact: true }).click()
  const budget = page.getByRole('dialog', { name: 'Add budget', exact: true })
  await pickDesignOption(page, budget.getByRole('combobox', { name: 'Category', exact: true }), 'Dining')
  await budget.getByRole('spinbutton', { name: 'Amount', exact: true }).fill('100')
  const budgetStart = budget.getByLabel('Start date', { exact: true })
  await budgetStart.click()
  await budgetStart.fill('2026-10-01')
  await budgetStart.press('Tab')
  await budget.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthExpense.snapshot({})).budgets[0]?.spent).toBe(12.3)
  await ledger.getByRole('button', { name: 'Overview', exact: true }).click()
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
  await openTrueNorthPlugin(page, 'Expenses')
  await ledger.getByRole('heading', { name: NAME, exact: true }).waitFor()
  expect((await scaffold.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(3)
  await ledger.locator('[data-expense-transaction]').filter({ hasText: NAME }).getByRole('checkbox').check()
  await ledger.getByRole('button', { name: 'Assign currency', exact: true }).click()
  const assignment = page.getByRole('dialog', { name: 'Assign currency', exact: true })
  await assignment.getByRole('combobox', { name: /^Currency/ }).fill('EUR')
  await assignment.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(
      async () =>
        (await scaffold.ctx.trueNorthExpense.snapshot({})).transactions.find(row => row.description === NAME)
          ?.currency,
    )
    .toBe('EUR')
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
  await ledger.locator('[data-expense-budget]').getByRole('button', { name: 'Delete', exact: true }).click()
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
