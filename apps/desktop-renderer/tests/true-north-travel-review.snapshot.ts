/** Replay a travel suggestion and edit its existing purchase in the native review. */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import {
  captureStableAria,
  compareOrRefreshGolden,
  fixtureUserPrompts,
  launchWebScaffold,
  recordFixture,
  watchConsole,
  webSnapshotMode,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, REPO_ROOT } from './support.ts'

const DIR = fileURLToPath(new URL('../../../snapshots/web/true-north-travel-review', import.meta.url))
const FIXTURE = join(DIR, 'session.v4.jsonl')
const MODE = webSnapshotMode()
const PROVIDER = 'true-north-travel-review'
const MODEL = 'review-trip'
const PROPOSAL = 'travel-review-train'

class TripReviewAdapter extends LlmAdapter {
  private suggested = false

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }

  override async *stream(): AsyncIterable<StreamChunk> {
    if (!this.suggested) {
      this.suggested = true
      const id = ToolCallId(PROPOSAL)
      const name = 'suggest_trip'
      const args = JSON.stringify({
        title: 'Train to Hangzhou',
        legs: [{ origin: 'Shanghai', destination: 'Hangzhou', mode: 'train',
          departAt: '2027-01-23T08:00', arriveAt: '2027-01-23T09:00' }],
        purchases: [{ title: 'Train ticket', kind: 'train', amount: 80 }],
      })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = 'The itinerary is ready to review.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('reviews an existing purchase under preparation actions without adding a task', async () => {
  const scaffold = await launchWebScaffold({
    ...(MODE === 'record' ? { recordingAdapter: { providers: [PROVIDER], adapter: new TripReviewAdapter() } }
      : { replayFixture: FIXTURE }),
    compareReplaySession: true,
    replayProviders: [{ id: PROVIDER, name: 'Itinerary review fixture', models: [{ id: MODEL }] }],
    extraOverlayPath: [
      join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
      join(DIR, '../true-north-automation/cordis.snapshot.yml'),
    ],
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: MODEL })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const settled = scaffold.whenTurnSettled()
  const input = page.locator('[data-composer-input]').first()
  const prompt = MODE === 'record' ? 'Suggest a train itinerary to Hangzhou with a planned ticket purchase.'
    : fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]!
  await input.fill(prompt)
  await input.press('Enter')
  const sessionId = await settled
  const proposal = page.locator(`[data-business-proposal="${PROPOSAL}"]`)
  await proposal.click()
  const review = page.locator(`[data-business-review="${PROPOSAL}"]`)
  const preparation = review.getByRole('region', { name: 'Preparation actions', exact: true })
  const purchase = preparation.getByRole('group', { name: 'Purchase', exact: true })
  const title = purchase.getByRole('textbox', { name: 'Title', exact: true })
  expect(await title.inputValue()).toBe('Train ticket')
  await title.fill('Reserved window seat')
  const add = preparation.getByRole('button', { name: 'Add action', exact: true })
  await add.press('Enter')
  const menu = page.getByRole('menu')
  await menu.getByRole('menuitem', { name: 'General action', exact: true }).waitFor()
  await menu.getByRole('menuitem', { name: 'Purchase', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  expect(await add.evaluate(element => element === document.activeElement)).toBe(true)
  expect(await title.inputValue()).toBe('Reserved window seat')
  expect(await preparation.getByRole('group', { name: 'General action', exact: true }).count()).toBe(0)
  expect((await scaffold.ctx.trueNorthTravel.snapshot()).trips).toEqual([])
  const aria = await captureStableAria(page, `[data-business-review="${PROPOSAL}"] section[aria-label="Preparation actions"]`,
    scaffold.workspaceCwd)
  if (MODE === 'record') await recordFixture(scaffold, sessionId, FIXTURE)
  else await compareOrRefreshGolden(join(DIR, 'review.expected.md'), aria, MODE)
  const type = purchase.getByRole('combobox', { name: 'Type', exact: true })
  await type.click()
  await page.getByRole('option', { name: 'Flight', exact: true }).waitFor()
  await page.getByRole('option', { name: 'Train', exact: true, selected: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('option', { name: 'Flight', exact: true }).waitFor({ state: 'hidden' })
  const artifacts = process.env.DSH_TRUE_NORTH_UI_ARTIFACT_DIR
  if (artifacts) {
    await mkdir(artifacts, { recursive: true })
    await add.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, 'travel-review-light.png'), animations: 'disabled' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 844 })
    await add.scrollIntoViewIfNeeded()
    await add.click()
    await page.screenshot({ path: join(artifacts, 'travel-review-dark-390.png'), animations: 'disabled' })
  }
  expect(await title.inputValue()).toBe('Reserved window seat')
  expect(tripwire.pageErrors).toEqual([])
})
