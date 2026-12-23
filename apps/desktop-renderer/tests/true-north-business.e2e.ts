/** Personal-affairs overlay: model suggestions, human edits and durable stock receipts in the real Web app. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type { InventoryCommandId } from '@deepseek-ai/dsh-true-north-inventory/types'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'
import { startDeviceListener } from './device-listener.ts'
import { expandTurnProcesses, REPO_ROOT } from './support.ts'

const NAME = 'Replacement water-filter cartridge for the household kitchen purifier'
const EXPECTED = fileURLToPath(new URL('./expected/true-north-business', import.meta.url))

class InventoryAdapter extends LlmAdapter {
  private request = 0
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const request = this.request++
    const calls: { id: string; tool: string; input: object }[] = []
    if (request === 0) {
      calls.push(...[{ title: NAME, unit: 'pcs', quantity: 3, locationName: 'Kitchen', minStock: 2, targetStock: 5 }, { title: 'Drinking water', unit: 'bottles' }]
        .map((input, index) => ({ id: `inventory-suggestion-${index + 1}`, tool: 'suggest_item', input })))
    } else if (request === 2) {
      calls.push({ id: 'inventory-read', tool: 'read_inventory', input: { collection: 'items' } })
    } else if (request === 3) {
      const result = options.messages.findLast(message => message.role === 'tool')
      const text = result?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') ?? ''
      const page: unknown = JSON.parse(text)
      if (page === null || typeof page !== 'object' || !('records' in page) || !Array.isArray(page.records))
        throw new Error('Inventory read did not return records')
      const item: unknown = page.records[0]
      if (item === null || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string')
        throw new Error('Inventory read did not identify the stocked item')
      calls.push({ id: 'inventory-movement', tool: 'suggest_movement', input: { itemId: item.id, type: 'outbound', quantity: 1, locationName: 'Kitchen' } })
    } else if (request === 5) {
      calls.push({ id: 'unavailable-item', tool: 'suggest_movement', input: { itemId: 'missing-item', type: 'outbound', quantity: 1 } })
    }
    if (calls.length > 0) {
      for (const [index, call] of calls.entries()) {
        const id = ToolCallId(call.id)
        const args = JSON.stringify(call.input)
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index, id, name: call.tool, argumentsDelta: args }
        yield { type: 'block-end', index, block: { type: 'tool-call', id, name: call.tool, arguments: args } }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = request === 1 ? 'Review the two inventory suggestions. No stock has been added.'
      : request === 6 ? 'That item is unavailable; no movement was proposed.' : 'Review the stock movement before applying it.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('reviews independent suggestions and applies only the edited, confirmed item across reload', async () => {
  const scaffold = await launchWebScaffold({
    browserEntry: true,
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['inventory-review-test'], new InventoryAdapter()))
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'inventory-review-test', model: 'inventory-review' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const { auth, origin } = await startDeviceListener(scaffold.ctx)
  const page = await browser.newPage({
    viewport: { width: 1680, height: 1000 }, locale: 'en-US', timezoneId: 'Asia/Shanghai', ignoreHTTPSErrors: true,
  })
  const tripwire = watchConsole(page)
  await page.goto(auth.invite(origin).url)
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  const callers: object[] = []
  scaffold.ctx.on('session/event', (_session, event) => {
    if (event.type === 'user/message' && event.data.source.kind === 'user' && 'principal' in event.data.source && event.data.source.principal)
      callers.push(event.data.source.principal)
  })
  const settled = scaffold.whenTurnSettled()
  const composer = page.locator('[data-composer-input]').first()
  await composer.fill('Suggest the kitchen filter cartridges and drinking water for review.')
  await composer.press('Enter')
  const sessionId = await settled
  const [device] = await auth.devices()
  expect(callers).toEqual([{ kind: 'remote-device', deviceId: device?.id }])
  const upload = await page.request.post(origin + '/api/session/uploadFileBinary?' + new URLSearchParams({
    sessionId, name: 'device.txt',
  }).toString(), { headers: { origin, 'content-type': 'application/octet-stream' }, data: Buffer.from('personal device') })
  expect(await upload.json()).toMatchObject({ ok: true })
  const first = page.locator('[data-business-proposal="inventory-suggestion-1"]')
  await first.waitFor()
  expect(await page.locator('[data-business-proposal]').count()).toBe(2)
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).items).toHaveLength(0)
  await first.click()
  const review = page.locator('[data-business-review="inventory-suggestion-1"]')
  await review.waitFor()
  await review.getByRole('spinbutton', { name: 'Initial quantity', exact: true }).fill('4')
  const response = page.getByText('Review the two inventory suggestions. No stock has been added.', { exact: true })
  await response.scrollIntoViewIfNeeded()
  const textBounds = await response.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const rects = [...range.getClientRects()].filter(rect => rect.width > 0)
    const first = rects[0], last = rects.at(-1)
    if (!first || !last) throw new Error('The settled assistant text has no visible range')
    return {
      start: { x: first.left + 1, y: first.top + first.height / 2 },
      end: { x: last.right - 1, y: last.top + last.height / 2 },
    }
  })
  await page.mouse.move(textBounds.start.x, textBounds.start.y)
  await page.mouse.down()
  try { await page.mouse.move(textBounds.end.x, textBounds.end.y, { steps: 10 }) }
  finally { await page.mouse.up() }
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain('the two inventory suggestions.')
  await composer.fill('Workbench draft')
  await composer.press('ControlOrMeta+a')
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Workbench draft')
  const heading = page.locator('[data-sidebar-workspace-header]').getByText('Sessions', { exact: true })
  const idleTitle = page.locator('[data-row-key^="session:"][aria-selected="true"]').getByText(/Suggest the kitchen/)
  await idleTitle.waitFor({ timeout: 5000 })
  await expect.poll(async () => {
    const [label, title] = await Promise.all([heading.boundingBox(), idleTitle.boundingBox()])
    return label && title && Math.abs(label.x - title.x) < 1
  }).toBe(true)
  const sessionRow = await page.locator('[data-row-key^="session:"][aria-selected="true"]').getAttribute('data-row-key')
  const opener = page.locator('[data-sidebar-workbench-toggle]')
  await opener.click()
  await expect.poll(() => opener.getAttribute('aria-expanded')).toBe('false')
  await opener.click()
  await page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: 'Modules', exact: true }).click()
  await page.getByRole('region', { name: 'Modules' }).waitFor()
  await review.waitFor()
  expect(await review.getByRole('spinbutton', { name: 'Initial quantity', exact: true }).inputValue()).toBe('4')
  await page.locator(`[data-row-key="${sessionRow}"]`).click()
  await expect.poll(() => composer.textContent()).toBe('Workbench draft')
  await composer.fill('')
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).items).toHaveLength(0)
  await page.setViewportSize({ width: 1024, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(() => review.evaluate(element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))).toBe(true)
  await compareOrRefreshGolden(join(EXPECTED, 'review.expected.md'), await captureStableAria(page, '[data-business-review="inventory-suggestion-1"]', scaffold.workspaceCwd), webSnapshotMode())
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) {
    await mkdir(artifacts, { recursive: true })
    await page.screenshot({ path: join(artifacts, 'review-light.png'), animations: 'disabled' })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await review.getByRole('button', { name: 'Confirm and apply', exact: true }).scrollIntoViewIfNeeded()
  await expect.poll(() => review.getByRole('button', { name: 'Confirm and apply', exact: true }).isVisible()).toBe(true)
  if (artifacts) await page.screenshot({ path: join(artifacts, 'review-dark-390.png'), animations: 'disabled' })
  await review.getByRole('button', { name: 'Confirm and apply', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthInventory.snapshot()).items[0]?.totalQuantity).toBe(4)
  await expect.poll(() => first.textContent()).toContain('Applied')
  const stock = await scaffold.ctx.trueNorthInventory.snapshot()
  expect(stock.items).toHaveLength(1)
  expect(stock.items[0]?.name).toBe(NAME)
  expect(stock.movements).toHaveLength(1)
  await page.setViewportSize({ width: 1680, height: 1000 })
  await page.reload()
  await first.waitFor()
  await first.click()
  await review.waitFor()
  expect(await review.getByRole('button', { name: 'Confirm and apply', exact: true }).count()).toBe(0)
  await review.getByRole('button', { name: 'View saved record', exact: true }).click()
  const viewed = page.getByRole('article', { name: NAME, exact: true })
  await viewed.getByText('4 pcs', { exact: true }).waitFor()
  expect(await first.isVisible()).toBe(true)
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).movements).toHaveLength(1)
  await viewed.getByRole('button', { name: 'Edit', exact: true }).click()
  const savedEditor = page.getByRole('dialog', { name: 'Edit item', exact: true })
  await savedEditor.getByRole('textbox', { name: 'Note', exact: true }).fill('Keep two spare cartridges.')
  await savedEditor.getByRole('button', { name: 'Save', exact: true }).click()
  await viewed.getByText('Keep two spare cartridges.', { exact: true }).waitFor()
  expect(await first.isVisible()).toBe(true)
  await page.locator('[data-business-proposal="inventory-suggestion-2"]').click()
  const secondReview = page.locator('[data-business-review="inventory-suggestion-2"]')
  await secondReview.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect.poll(() => page.locator('[data-business-proposal="inventory-suggestion-2"]').textContent()).toContain('Dismissed')
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).items).toHaveLength(1)
  const movementSettled = scaffold.whenTurnSettled()
  await composer.fill('Suggest issuing one cartridge from the kitchen stock.')
  await composer.press('Enter')
  await movementSettled
  await page.locator('[data-business-proposal="inventory-movement"]').click()
  const movement = page.locator('[data-business-review="inventory-movement"]')
  await movement.waitFor()
  await scaffold.ctx.trueNorthInventory.execute({ kind: 'recordMovement', itemId: stock.items[0]!.id,
    locationId: stock.locations[0]!.id, type: 'inbound', quantity: 2 }, 'concurrent-receipt' as InventoryCommandId)
  await movement.getByText('Stock changed after this suggestion was prepared. Review the current quantity before confirming.', { exact: true }).waitFor()
  await movement.getByRole('button', { name: 'Confirm and apply', exact: true }).click()
  await movement.getByText('The record changed before confirmation. Review the current record before trying again.', { exact: true }).waitFor()
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).items[0]?.totalQuantity).toBe(6)
  expect(await movement.getByRole('textbox', { name: 'Storage location name', exact: true }).inputValue()).toBe('Kitchen')
  const locationReview = await captureStableAria(page, '[data-business-review="inventory-movement"]', scaffold.workspaceCwd)
  if (artifacts) {
    await writeFile(join(artifacts, 'movement-location-review-conflict.aria.md'), `${locationReview}\n`)
    await movement.screenshot({ path: join(artifacts, 'movement-location-review-conflict.png'), animations: 'disabled' })
  }
  await compareOrRefreshGolden(join(EXPECTED, 'movement-location-review-conflict.expected.md'), locationReview, webSnapshotMode())
  await movement.getByRole('button', { name: 'Use reviewed current stock', exact: true }).click()
  await movement.getByRole('button', { name: 'Confirm and apply', exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.trueNorthInventory.snapshot()).items[0]?.totalQuantity).toBe(5)
  await expect.poll(() => movement.getByText('Stock changed after this suggestion was prepared. Review the current quantity before confirming.', { exact: true }).count()).toBe(0)
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).movements).toHaveLength(3)
  const failedSettled = scaffold.whenTurnSettled()
  await composer.fill('Suggest a movement for an unavailable item.')
  await composer.press('Enter')
  await failedSettled
  await page.setViewportSize({ width: 1024, height: 900 })
  await expandTurnProcesses(page)
  await page.getByText('Unable to complete', { exact: true }).click()
  const toolError = page.getByText('Choose an existing active inventory item.', { exact: false }).last()
  await toolError.waitFor()
  expect(await toolError.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  if (artifacts) {
    await toolError.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, 'tool-error-1024.png'), animations: 'disabled' })
  }
  expect((await scaffold.ctx.trueNorthInventory.snapshot()).movements).toHaveLength(3)
  expect(tripwire.pageErrors).toEqual([])
  expect(tripwire.warnings).toEqual([])
})
