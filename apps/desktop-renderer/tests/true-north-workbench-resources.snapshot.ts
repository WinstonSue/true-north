/** Replay settled resource links against current records in the global workbench. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import { captureStableAria, compareOrRefreshGolden, fixtureUserPrompts, launchWebScaffold, recordFixture, watchConsole, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, REPO_ROOT } from './support.ts'

const DIR = fileURLToPath(new URL('../../../snapshots/web/true-north-workbench-resources', import.meta.url))
const FIXTURE = join(DIR, 'session.v4.jsonl')
const MODE = webSnapshotMode()
const PROVIDER = 'true-north-workbench-resources'
const MODEL = 'workbench-resources'

class ResourceLinksAdapter extends LlmAdapter {
  text = ''

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }

  override async *stream(): AsyncIterable<StreamChunk> {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: this.text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('edits the exact Library record in one workbench tab and can open its full page', async () => {
  const adapter = new ResourceLinksAdapter()
  const scaffold = await launchWebScaffold({
    ...(MODE === 'record' ? { recordingAdapter: { providers: [PROVIDER], adapter } } : { replayFixture: FIXTURE }),
    compareReplaySession: true,
    replayProviders: [{ id: PROVIDER, name: 'Workbench resources fixture', models: [{ id: MODEL }] }],
    extraOverlayPath: [
      join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
      join(DIR, '../true-north-automation/cordis.snapshot.yml'),
    ],
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const seed = async (slug: string, title: string): Promise<string> => {
    const result = await scaffold.ctx.trueNorthLibrary.execute({ kind: 'saveUrlBookmark',
      url: `https://example.com/${slug}`, title }, brandString<LibraryCommandId>(`workbench-${slug}`))
    if (result.status !== 'applied') throw new Error(`Could not seed bookmark ${slug}`)
    return result.resource.uri
  }
  const first = await seed('first', 'First saved page'), second = await seed('second', 'Second saved page')
  adapter.text = `Open [First saved page](${first}) or ${second}. [Unavailable page](tn://library/bookmarks/missing).`
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: MODEL })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-input]').first()
  const prompt = MODE === 'record' ? 'Show links to the saved pages.' : fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]!
  const settled = scaffold.whenTurnSettled()
  await composer.fill(prompt)
  await composer.press('Enter')
  const session = await settled
  await composer.fill('Keep this unsent resource note')
  const sidebar = page.locator('[data-sidebar-right-panel]')
  const libraryTab = sidebar.getByRole('tab').filter({ hasText: /^Library$/u })
  await page.getByRole('button', { name: 'First saved page', exact: true }).click()
  await sidebar.getByRole('heading', { name: 'First saved page', exact: true }).waitFor()
  const tabId = await libraryTab.getAttribute('data-dockkit-tab')
  await sidebar.getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit', exact: true })
  const title = editor.getByRole('textbox', { name: 'Title', exact: true })
  await expect.poll(() => title.inputValue()).toBe('First saved page')
  await title.fill('First revised page')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await sidebar.getByRole('heading', { name: 'First revised page', exact: true }).waitFor()
  expect(await composer.textContent()).toBe('Keep this unsent resource note')
  await page.getByRole('button', { name: second, exact: true }).click()
  await sidebar.getByRole('heading', { name: 'Second saved page', exact: true }).waitFor()
  expect(await libraryTab.count()).toBe(1)
  expect(await libraryTab.getAttribute('data-dockkit-tab')).toBe(tabId)
  await page.getByRole('button', { name: 'Unavailable page', exact: true }).click()
  await page.getByRole('alert').getByText('This record could not be found.', { exact: true }).waitFor()
  expect(await sidebar.getByRole('heading', { name: 'Second saved page', exact: true }).isVisible()).toBe(true)
  expect(await composer.textContent()).toBe('Keep this unsent resource note')
  const aria = await captureStableAria(page, 'article[aria-label="Second saved page"]', scaffold.workspaceCwd)
  if (MODE === 'record') await recordFixture(scaffold, session, FIXTURE)
  else await compareOrRefreshGolden(join(DIR, 'record.expected.md'), aria, MODE)
  await sidebar.getByRole('button', { name: 'Open full page', exact: true }).click()
  await page.getByRole('heading', { name: 'Library', level: 1, exact: true }).waitFor()
  await page.locator('article[aria-current="true"]').getByRole('checkbox', { name: 'Second saved page', exact: true }).waitFor()
  expect(tripwire.pageErrors).toEqual([])
})
