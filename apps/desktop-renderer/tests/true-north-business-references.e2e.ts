/** Keyless composer selection, user-message replay, and current-record navigation. */
import { businessBrowser, businessUrl } from './device-listener.ts'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type { GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import type { TravelCommandId } from '@deepseek-ai/dsh-true-north-travel/types'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, REPO_ROOT } from './support.ts'

const provider = 'true-north-references-test'
const label = 'Soccer [practice] with family'

class ReferenceAdapter extends LlmAdapter {
  userText = ''

  override async resolveModel(name: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider: name, id: model, name: model }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.userText = options.messages.filter(message => message.role === 'user')
      .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
    const text = 'I have the intended goal.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('keeps the selected record identity in the draft and persisted user message', async () => {
  const scaffold = await launchWebScaffold({
    firstUse: true,
    extraOverlayPath: join(REPO_ROOT, 'packages/true-north/true-north-app/cordis.patch.yml'),
    extraInstallAnchors: [join(REPO_ROOT, 'packages/true-north/true-north-app/package.json')],
    agentPresets: { default: 'personal' },
  })
  onTestFinished(() => scaffold.close())
  const adapter = new ReferenceAdapter()
  scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([provider], adapter))
  await scaffold.ctx.agentDefaultModel.saveSelection({ provider, model: provider })
  const service = scaffold.ctx.trueNorthGrowth
  const goal = await service.execute({ kind: 'createGoal', input: { name: label, type: 'vision' } },
    brandString<GrowthCommandId>('reference-goal'))
  if (goal.status !== 'applied') throw new Error('Could not seed the selectable goal')
  for (let index = 0; index < 12; index++) {
    const result = await service.execute({
      kind: 'createGoal', input: { name: `Matchpool goal ${index}`, type: 'vision' },
    }, brandString<GrowthCommandId>(`reference-pool-goal-${index}`))
    expect(result.status).toBe('applied')
  }
  const taskParent = (await service.snapshot()).goals.find(candidate => candidate.name === 'Matchpool goal 0')
  if (!taskParent) throw new Error('Could not find the task fixture parent')
  const task = await service.execute({ kind: 'createTask', input: { name: 'Matchpool task', goalId: taskParent.id } },
    brandString<GrowthCommandId>('reference-pool-task'))
  expect(task.status).toBe('applied')
  const trip = await scaffold.ctx.trueNorthTravel.execute({
    kind: 'createTrip',
    input: {
      title: 'Matchpool trip',
      legs: [{
        origin: 'Shanghai', destination: 'Hangzhou', mode: 'train',
        departAt: '2026-11-20T08:00', arriveAt: '2026-11-20T10:00',
      }],
    },
  }, brandString<TravelCommandId>('reference-pool-trip'))
  expect(trip.status).toBe('applied')
  const browser = await businessBrowser()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  await page.goto(await businessUrl(scaffold))
  await page.locator('[data-composer-input][contenteditable=true]').first().waitFor({ timeout: 10000 })
  const composer = page.locator('[data-composer-input]').first()
  await composer.pressSequentially('@Matchpool')
  await page.getByRole('option', { name: 'Matchpool task', exact: true }).waitFor()
  await page.getByRole('option', { name: 'Matchpool trip', exact: true }).waitFor()
  expect(await page.getByRole('option', { name: /^Matchpool/u }).count()).toBe(12)
  await composer.press('Escape')
  await composer.fill('')
  await composer.pressSequentially('Open @Soccer')
  await page.getByRole('option', { name: label, exact: true }).click()
  const selected = composer.getByText(label, { exact: true })
  await selected.waitFor()
  await page.reload()
  await selected.waitFor()
  const settled = scaffold.whenTurnSettled()
  await composer.press('End')
  await composer.press('Enter')
  await settled
  expect(adapter.userText).toContain(goal.resource.uri)
  await page.reload()
  const reference = page.getByRole('button', { name: '@' + label, exact: true })
  await reference.waitFor()
  await composer.fill('Keep this unsent draft')
  await reference.click()
  const sidebar = page.locator('[data-sidebar-right-panel]')
  await sidebar.getByRole('heading', { name: label, exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await sidebar.getByRole('button', { name: 'Open full page', exact: true }).click()
  await page.getByRole('region', { name: 'Growth', exact: true }).getByText(label, { exact: true }).first().waitFor()
  await expect.poll(() => sidebar.getAttribute('data-sidebar-right-open')).toBe(null)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('[data-row-key^="session:"]').first().click()
  await expect.poll(() => composer.textContent()).toBe('Keep this unsent draft')
  const row = (await service.snapshot()).goals.find(goal => goal.name === label)
  if (!row) throw new Error('The linked goal disappeared before its deletion test')
  const deletion = await service.execute({ kind: 'delete', collection: 'goals', id: row.id, expectedRevision: row.revision },
    brandString<GrowthCommandId>('remove-reference-goal'))
  expect(deletion.status).toBe('applied')
  await reference.click()
  await page.getByRole('alert').getByText('This record could not be found.', { exact: true }).waitFor()
  expect(tripwire.pageErrors).toEqual([])
})
