/** Real loopback HTTP verifies durable event admission and scoped business answers. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi, type TestContext } from 'vitest'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { SessionId } from '@deepseek-ai/dsh-session'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { brandString } from '@deepseek-ai/dsh-brand'
import Automation from '../src/index.ts'
import type * as T from '../src/types.ts'

async function fixture(test: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'automation-http-'))
  const ctx = new Context()
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Credentials, { path: join(root, 'credentials.yml'), watch: false })
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.credentials.set(credentialRef('AUTOMATION_HTTP_TEST'), 'fixture-secret')
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  const application = ctx.plugin(Automation, { databasePath: join(root, 'automation.sqlite'), ingressPath: '/events',
    ingressSecretRef: 'AUTOMATION_HTTP_TEST', ingressSource: 'signed-fixture', publicUrl: 'https://example.test', pollIntervalMs: 10,
    maxDepth: 8, pageSize: 100, maxInputBytes: 262144, maxResultItems: 100, replyLifetimeMs: 604800000,
    notificationRetryDelayMs: 30000 })
  await application
  return { ctx, application, automation: ctx.trueNorthAutomation, origin: `http://127.0.0.1:${ctx.webServer.port}` }
}
const rule = (id: string): T.AutomationRuleInput => ({ id: brandString<T.AutomationRuleId>(id), title: 'Personal reminder',
  enabled: true, source: 'signed-fixture', eventTypes: ['fixture.changed'], action: { kind: 'assistant', instructions: 'Summarize the event.', preset: 'personal' },
  outputSchema: { type: 'object' }, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [] })

it('authenticates before admission, rejects executor fields and commits one logical event on duplicate delivery', async (test) => {
  const f = await fixture(test)
  await f.automation.saveRule({ requestId: brandString<T.AutomationRequestId>('rule'), rule: rule('personal') })
  const input = { id: 'delivery-1', type: 'fixture.changed', matterKey: 'one', payload: { value: 1 } }
  const send = (data: object, authenticated = true) => fetch(`${f.origin}/events`, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(authenticated ? { authorization: 'Bearer fixture-secret' } : {}) }, body: JSON.stringify(data) })
  expect((await send(input, false)).status).toBe(401)
  expect((await f.automation.snapshot()).events).toHaveLength(0)
  expect((await send({ ...input, source: 'privileged', action: { kind: 'project' } })).status).toBe(400)
  const accepted = await send(input)
  expect(accepted.status).toBe(202)
  const receipt: unknown = await accepted.json()
  expect(await (await send(input)).json()).toEqual(receipt)
  expect((await send({ ...input, payload: { value: 2 } })).status).toBe(400)
  const state = await f.automation.snapshot()
  expect(state.events).toHaveLength(1)
  expect(state.operations).toHaveLength(1)
  expect(state.events[0]?.source).toBe('signed-fixture')
})

it('renders scoped questions, rejects forged or changed answers and replays a confirmed answer receipt', async (test) => {
  const f = await fixture(test)
  const sessionId = brandString<SessionId>('fixture-session')
  f.ctx.effect(() => f.automation.registerExecutor('assistant', {
    submit: async () => ({ kind: 'assistant', reference: 'session:fixture', sessionId }),
    observe: async () => ({ status: 'pending' }),
  }))
  await f.automation.saveRule({ requestId: brandString<T.AutomationRequestId>('rule'), rule: rule('question') })
  const operation = await f.automation.start({ requestId: brandString<T.AutomationRequestId>('start'), ruleId: rule('question').id, matterKey: 'one', payload: {} })
  await expect.poll(async () => (await f.automation.operation(operation.id))?.execution?.sessionId).toBe('fixture-session')
  const running = (await f.automation.operation(operation.id))!
  await f.automation.submitResult(operation.id, sessionId, running.attempt, { outcome: 'done', summary: 'Choose a color.', output: {},
    questions: [{ key: 'color', prompt: 'Choose <blue> or green', choices: ['blue', 'green'] }], notices: [], rechecks: [], events: [] })
  const question = (await f.automation.questionsFor(operation.id))[0]!
  const link = new URL((await f.automation.replyLink(question))!)
  const local = new URL(link.pathname + link.search, f.origin)
  const page = await fetch(local)
  expect(page.status).toBe(200)
  expect(await page.text()).toContain('Choose &lt;blue&gt; or green')
  expect((await f.automation.question(question.id))?.status).toBe('open')
  const forged = new URL(local)
  forged.searchParams.set('revision', '99')
  expect((await fetch(forged)).status).toBe(403)
  await f.ctx.credentials.set(credentialRef('AUTOMATION_HTTP_TEST'), 'replacement-secret')
  expect((await fetch(local)).status).toBe(403)
  await f.ctx.credentials.set(credentialRef('AUTOMATION_HTTP_TEST'), 'fixture-secret')
  const answer = (value: string) => fetch(local, { method: 'POST', body: new URLSearchParams({ answer: value }) })
  expect((await answer('outside-choice')).status).toBe(400)
  expect((await f.automation.question(question.id))?.status).toBe('open')
  const accepted = await answer('blue')
  expect(accepted.status).toBe(200)
  const receipt: unknown = await accepted.json()
  const repeated = await answer('blue')
  expect(repeated.status).toBe(200)
  expect(await repeated.json()).toEqual(receipt)
  expect((await answer('green')).status).toBe(409)
  expect((await fetch(local)).status).toBe(409)
  expect((await f.automation.question(question.id))?.answer).toBe('blue')
  await expect.poll(async () => (await f.automation.operation(operation.id))?.attempt).toBeGreaterThan(running.attempt)
  const continued = await f.automation.operation(operation.id)
  if (!continued) throw new Error('Expected the continued operation')
  await f.automation.submitResult(operation.id, sessionId, continued.attempt, { outcome: 'done', summary: 'Choose again.',
    output: {}, questions: [{ key: 'color', prompt: 'Choose the next color', choices: ['blue', 'green'] }],
    notices: [], rechecks: [], events: [] })
  expect((await answer('blue')).status).toBe(200)
  expect((await f.automation.question(question.id))?.revision).toBe(2)
  expect((await f.automation.question(question.id))?.answer).toBeNull()
})

it('withdraws its route and drains an authenticated partial request before unloading the source', async (test) => {
  const f = await fixture(test)
  const entered = Promise.withResolvers<undefined>(), resolve = f.ctx.credentials.resolve.bind(f.ctx.credentials)
  const spy = vi.spyOn(f.ctx.credentials, 'resolve').mockImplementation(async (ref) => {
    const value = await resolve(ref)
    entered.resolve(undefined)
    return value
  })
  test.onTestFinished(() => { spy.mockRestore() })
  const pending = request(`${f.origin}/events`, { method: 'POST', headers: {
    authorization: 'Bearer fixture-secret', 'content-type': 'application/json', 'content-length': '1024',
  } })
  const closed = new Promise<void>((done) => { pending.once('close', done) })
  const outcome = new Promise<'closed' | 'response'>((done) => {
    pending.once('error', () => { done('closed') })
    pending.once('response', (response) => { response.resume(); done('response') })
  })
  test.onTestFinished(async () => { pending.destroy(); await closed })
  pending.write('{')
  await entered.promise
  await f.application.dispose()
  expect(await outcome).toBe('closed')
  await closed
  expect((await fetch(`${f.origin}/events`, { method: 'POST' })).status).toBe(404)
})
