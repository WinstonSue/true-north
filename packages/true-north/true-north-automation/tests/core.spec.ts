/** Real SQLite admission, frozen grants and lifecycle races without external services. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { expect, it, vi, type TestContext } from 'vitest'
import Automation from '../src/index.ts'
import { AutomationDatabase } from '../src/database.ts'
import { admitEvent } from '../src/operations.ts'
import { AutomationError } from '../src/error.ts'
import type * as T from '../src/types.ts'

vi.mock('../src/adapters.ts', () => ({ registerAutomationAdapters: () => {} }))

const ruleId = (value: string) => brandString<T.AutomationRuleId>(value)
const requestId = (value: string) => brandString<T.AutomationRequestId>(value)
const rule = (id = 'one', input: Partial<T.AutomationRuleInput> = {}): T.AutomationRuleInput => ({
  id: ruleId(id), title: id, enabled: true, source: 'test', eventTypes: ['item.*'],
  action: { kind: 'assistant', instructions: 'Read the material and propose a result.', preset: 'test' },
  outputSchema: { type: 'object' }, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [], ...input,
})
const event = (id: string, payload: T.AutomationFields = {}): T.AutomationEventInput => ({
  source: 'test', id, type: 'item.changed', matterKey: 'one', payload,
})
const result = (input: Partial<T.AutomationResult> = {}): T.AutomationResult => ({
  outcome: 'done', summary: 'Checked the current business records.', output: {}, questions: [], notices: [], rechecks: [], events: [], ...input,
})

async function fixture(test: TestContext, path?: string, pageSize = 2, maxInputBytes = 262144) {
  const directory = await mkdtemp(join(tmpdir(), 'automation-core-')), ctx = new Context()
  const databasePath = path ?? join(directory, 'automation.sqlite')
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Automation, { databasePath, pageSize, pollIntervalMs: 10, maxDepth: 8,
    maxInputBytes, maxResultItems: 100, ingressPath: '', ingressSecretRef: '', ingressSource: 'http', publicUrl: '',
    replyLifetimeMs: 604800000, notificationRetryDelayMs: 30000 })
  const service = ctx.trueNorthAutomation
  let request = 0
  const save = (value = rule()) => service.saveRule({ requestId: requestId(`save:${++request}`), rule: value })
  const start = (id = 'one', payload: T.AutomationFields = {}, matterKey = 'one') => service.start({
    requestId: requestId(`start:${++request}`), ruleId: ruleId(id), payload, matterKey,
  })
  const attach = (provider: Partial<T.AutomationExecutor> = {}) => {
    const execution: T.AutomationExecution = { kind: 'assistant', reference: 'session:internal', sessionId: SessionId('internal') }
    const dispose = service.registerExecutor('assistant', {
      submit: async (operation) => { await service.reserveExecution(operation.id, execution); return execution },
      observe: async () => ({ status: 'pending' }), ...provider,
    })
    test.onTestFinished(dispose)
    return dispose
  }
  const running = async (operation: T.AutomationOperation) => {
    await expect.poll(async () => (await service.operation(operation.id))?.execution?.sessionId).toBe('internal')
    const value = await service.operation(operation.id)
    if (!value) throw new Error('Expected the admitted operation')
    return value
  }
  return { ctx, service, path: databasePath, save, start, attach, running }
}

it('admits duplicate events once, refuses changed input and confines matching to the authenticated source', async (test) => {
  const f = await fixture(test)
  await f.save()
  await f.save(rule('two'))
  const [first, second] = await Promise.all([f.service.ingest(event('first')), f.service.ingest(event('first'))])
  expect(first.event).toEqual(second.event)
  expect(first.operations).toHaveLength(2)
  expect(new Set(first.operations.map(value => value.id))).toEqual(new Set(second.operations.map(value => value.id)))
  await expect(f.service.ingest(event('first', { changed: true }))).rejects.toMatchObject({ code: 'AUTOMATION_REQUEST_CONFLICT' })
  expect((await f.service.ingest({ ...event('other'), source: 'different' })).operations).toEqual([])
  expect((await f.service.snapshot()).operations).toHaveLength(2)
})

it('merges pending matter material but retains every payload and freezes rule revisions', async (test) => {
  const f = await fixture(test)
  await f.save()
  const first = await f.service.ingest(event('first', { value: 1 }))
  const second = await f.service.ingest(event('second', { value: 2 }))
  expect(second.operations[0]?.id).toBe(first.operations[0]?.id)
  expect(second.operations[0]?.input).toEqual({ value: 2 })
  expect((await f.service.eventsFor(second.operations[0]!.id)).map(value => value.payload)).toEqual([{ value: 1 }, { value: 2 }])
  await f.save(rule('one', { title: 'New frozen revision' }))
  const next = await f.service.ingest(event('third'))
  expect(next.operations[0]?.id).not.toBe(first.operations[0]?.id)
  expect((await f.service.operation(first.operations[0]!.id))?.rule.revision).toBe(1)
  expect(next.operations[0]?.rule.revision).toBe(2)
})

it('starts new rule revisions after the committed source head without lexicographic cursor comparisons', async (test) => {
  const f = await fixture(test)
  let head = '9'
  const remove = f.service.registerSourceCursor('business', async () => head)
  const request = { requestId: requestId('save-business'), rule: rule('business', { source: 'business' }) }
  await f.service.saveRule(request)
  expect((await f.service.ingestCommitted({ ...event('old'), source: 'business' }, '9')).operations).toEqual([])
  expect((await f.service.ingestCommitted({ ...event('fresh'), source: 'business' }, '10')).operations).toHaveLength(1)
  head = '12'
  await f.service.setRuleEnabled({ requestId: requestId('pause'), id: ruleId('business'), enabled: false })
  await f.service.setRuleEnabled({ requestId: requestId('resume'), id: ruleId('business'), enabled: true })
  expect((await f.service.ingestCommitted({ ...event('backlog'), source: 'business' }, '11')).operations).toEqual([])
  await remove()
  expect((await f.service.saveRule(request)).revision).toBe(1)
  await expect(f.save(rule('unavailable', { source: 'business' }))).rejects.toMatchObject({ code: 'AUTOMATION_CONFIGURATION' })
})

it('requires explicit historical replay and retains exact manual request receipts after later matter merges', async (test) => {
  const f = await fixture(test)
  const past = await f.service.ingest(event('past'))
  await f.save()
  expect((await f.service.snapshot()).operations).toEqual([])
  const replay = { requestId: requestId('replay'), ruleId: ruleId('one'), eventIds: [past.event.eventId] }
  const admitted = await f.service.replay(replay)
  expect(admitted).toHaveLength(1)
  expect(await f.service.replay(replay)).toEqual(admitted)
  const first = { requestId: requestId('manual-one'), ruleId: ruleId('one'), payload: { value: 1 }, matterKey: 'manual' }
  const manual = await f.service.start(first)
  const merged = await f.service.start({ ...first, requestId: requestId('manual-two'), payload: { value: 2 } })
  expect(merged.id).toBe(manual.id)
  expect(merged.input).toEqual({ value: 2 })
  expect(await f.service.start(first)).toEqual(manual)
  expect((await f.service.operation(manual.id))?.input).toEqual({ value: 2 })
})

it('accepts complete results once, rejects output violations and preserves missing execution authority', async (test) => {
  const f = await fixture(test)
  await f.save(rule('one', { outputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] } }))
  f.attach()
  const operation = await f.running(await f.start())
  await expect(f.service.submitResult(operation.id, SessionId('foreign'), operation.attempt, result({ output: { value: 1 } })))
    .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  await expect(f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({ output: { value: 'bad' } })))
    .rejects.toMatchObject({ code: 'AUTOMATION_INVALID_INPUT' })
  const accepted = await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({ output: { value: 1 } }))
  expect(accepted.status).toBe('completed')
  expect(await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({ output: { value: 1 } }))).toEqual(accepted)
  await expect(f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({ output: { value: 2 } })))
    .rejects.toMatchObject({ code: 'AUTOMATION_REQUEST_CONFLICT' })
})

it('bounds observed completion bytes without discarding its accepted execution reference', async (test) => {
  const f = await fixture(test, undefined, 2, 1024)
  await f.save()
  let output = { text: 'Small observed output.' }, submissions = 0
  f.attach({ submit: async () => {
    submissions++
    return { kind: 'assistant', reference: 'session:internal', sessionId: SessionId('internal') }
  }, observe: async () => ({ status: 'completed', output, summary: 'Observed completion.' }) })
  const accepted = await f.start('one', {}, 'small')
  await expect.poll(async () => (await f.service.operation(accepted.id))?.status).toBe('completed')
  output = { text: '界'.repeat(400) }
  const oversized = await f.start('one', {}, 'large')
  await expect.poll(async () => (await f.service.operation(oversized.id))?.status).toBe('result_unknown')
  const unknown = (await f.service.operation(oversized.id))!
  expect(unknown.output).toBeNull()
  expect(unknown.execution?.reference).toBe('session:internal')
  expect(unknown.problem).toContain('byte limit')
  expect(submissions).toBe(2)
})

it('persists acceptance returned during service shutdown before closing the database', async (test) => {
  const f = await fixture(test), entered = Promise.withResolvers<undefined>(), stopping = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  await f.save()
  f.attach({ submit: async (_operation, signal) => {
    signal.addEventListener('abort', () => { stopping.resolve(undefined) }, { once: true })
    entered.resolve(undefined)
    await release.promise
    return { kind: 'assistant', reference: 'session:accepted-during-shutdown', sessionId: SessionId('internal') }
  } })
  try {
    const operation = await f.start()
    await entered.promise
    const closing = f.ctx.fiber.dispose()
    await stopping.promise
    release.resolve(undefined)
    await closing
    const database = new AutomationDatabase(f.path)
    await database.open()
    try {
      expect((await database.transaction(tx => tx.get('operation', operation.id)))?.execution)
        .toMatchObject({ reference: 'session:accepted-during-shutdown', sessionId: SessionId('internal') })
    } finally { await database.close() }
  } finally { release.resolve(undefined) }
})

it('keeps all open questions visible, counts answers once and continues with unchanged ancestry', async (test) => {
  const f = await fixture(test, undefined, 1)
  await f.save()
  const parent = await f.start()
  f.attach()
  const operation = await f.running(parent)
  await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({
    questions: [{ key: 'first', prompt: 'Proceed?', choices: ['yes', 'no'] }, { key: 'second', prompt: 'Which record?', choices: [] }],
    rechecks: [{ key: 'duplicate-wait', at: '2099-01-01T00:00:00.000Z', reason: 'Same blocker' }],
  }))
  const questions = await f.service.questionsFor(operation.id)
  expect((await f.service.snapshot()).questions).toHaveLength(2)
  expect((await f.service.snapshot()).rechecks).toEqual([])
  const first = questions[0]!, second = questions[1]!
  const answer = { requestId: requestId('answer:first'), questionId: first.id, revision: first.revision, answer: 'yes' }
  expect((await f.service.answer(answer)).status).toBe('waiting_answer')
  expect((await f.service.answer(answer)).status).toBe('waiting_answer')
  await expect(f.service.answer({ ...answer, requestId: requestId('answer:changed'), answer: 'no' }))
    .rejects.toMatchObject({ code: 'AUTOMATION_REQUEST_CONFLICT' })
  await f.service.answer({ requestId: requestId('answer:second'), questionId: second.id, revision: second.revision, answer: 'Record A' })
  await expect.poll(async () => (await f.service.operation(operation.id))?.attempt).toBe(2)
  const resumed = await f.service.operation(operation.id)
  expect([resumed?.depth, resumed?.rootId, resumed?.parentId]).toEqual([parent.depth, parent.rootId, parent.parentId])
})

it('updates keyed reviews and fires them once without inventing a new root', async (test) => {
  const f = await fixture(test)
  await f.save()
  f.attach()
  const operation = await f.running(await f.start())
  await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({
    rechecks: [{ key: 'review', at: '2099-01-01T00:00:00.000Z', reason: 'Check again' }],
  }))
  expect((await f.service.operation(operation.id))?.status).toBe('waiting_recheck')
  const review = await f.service.recheck({ requestId: requestId('review:now'), operationId: operation.id,
    at: '2000-01-01T00:00:00.000Z', reason: 'Review now' })
  expect(review.key).toBe('manual')
  await expect.poll(async () => (await f.service.operation(operation.id))?.attempt).toBe(2)
  expect((await f.service.operation(operation.id))?.rootId).toBe(operation.rootId)
})

it('limits inherited child grants and prevents an over-depth event from merging into pending work', async (test) => {
  const f = await fixture(test)
  await f.save(rule('one', { childRuleIds: [ruleId('child')] }))
  await f.save(rule('child', { childRuleIds: [ruleId('grandchild')] }))
  await f.save(rule('grandchild'))
  const parent = await f.start()
  const child = await f.service.ingestFromOperation(event('child'), parent.id)
  expect(child.operations.map(value => value.ruleId)).toEqual(['child'])
  const current = child.operations[0]!
  expect([current.depth, current.parentId, current.rootId]).toEqual([1, parent.id, parent.rootId])
  expect(current.allowedRuleIds).toEqual([ruleId('child')])
  expect((await f.service.ingestFromOperation(event('grandchild'), current.id)).operations).toEqual([])
  const directory = await mkdtemp(join(tmpdir(), 'automation-depth-')), db = new AutomationDatabase(join(directory, 'data.sqlite'))
  test.onTestFinished(async () => { await db.close(); await rm(directory, { recursive: true, force: true }) })
  await db.open()
  const frozen = { ...rule(), revision: 1, createdAt: parent.createdAt, updatedAt: parent.createdAt, activatedAfter: 0 }
  await db.transaction(tx => tx.put('rule', frozen.id, frozen))
  const normal = await db.transaction(tx => admitEvent(tx, event('normal'), 8))
  const blocked = await db.transaction(tx => admitEvent(tx, event('too-deep'), 8,
    { depth: 9, parentId: null, rootId: null, allowedRuleIds: null }))
  expect(blocked.operations[0]?.status).toBe('blocked')
  expect(blocked.operations[0]?.id).not.toBe(normal.operations[0]?.id)
})

it('retains an accepted reference through cancellation during submission and confirms interruption separately', async (test) => {
  const f = await fixture(test), entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  await f.save()
  let cancelled = false
  f.attach({ submit: async () => { entered.resolve(undefined); await release.promise
    return { kind: 'assistant', reference: 'session:internal', sessionId: SessionId('internal') } },
  cancel: async () => { cancelled = true },
  observe: async () => cancelled ? { status: 'cancelled', reason: 'Confirmed stop' } : { status: 'pending' },
  })
  try {
    const operation = await f.start()
    await entered.promise
    expect((await f.service.cancel({ requestId: requestId('cancel'), operationId: operation.id })).status).toBe('cancel_pending')
    release.resolve(undefined)
    await expect.poll(async () => (await f.service.operation(operation.id))?.status).toBe('cancelled')
    expect((await f.service.operation(operation.id))?.execution?.reference).toBe('session:internal')
  } finally { release.resolve(undefined) }
})

for (const known of [true, false]) it(`cancels reference-free ${known ? 'configuration failure' : 'unknown submission'} safely`, async (test) => {
  const f = await fixture(test)
  await f.save()
  let submissions = 0, cancellations = 0
  f.attach({ submit: async () => {
    submissions++
    if (known) throw new AutomationError('AUTOMATION_CONFIGURATION', 'The required protocol is unavailable before submission.')
    throw new Error('The external acceptance outcome is unknown.')
  }, cancel: async () => { cancellations++ } })
  const operation = await f.start()
  await expect.poll(async () => (await f.service.operation(operation.id))?.status).toBe(known ? 'blocked' : 'result_unknown')
  const failed = (await f.service.operation(operation.id))!
  expect(failed.execution).toBeNull()
  expect(failed.attempt).toBe(1)
  const cancelled = await f.service.cancel({ requestId: requestId('cancel'), operationId: operation.id })
  expect(cancelled.status).toBe(known ? 'cancelled' : 'cancel_pending')
  expect(cancelled.executionStatus).toBe(known ? 'configuration_blocked' : 'unknown')
  expect(submissions).toBe(1)
  expect(cancellations).toBe(0)
})

it('settles previously saved configuration-only cancellation after restart without an executor', async (test) => {
  const f = await fixture(test)
  await f.save()
  const known = await f.start('one', {}, 'known'), unknown = await f.start('one', {}, 'unknown')
  await f.ctx.fiber.dispose()
  const database = new AutomationDatabase(f.path)
  await database.open()
  try {
    await database.transaction(async (tx) => {
      await tx.put('operation', known.id, { ...known, status: 'cancel_pending', attempt: 1, executionStatus: 'configuration_blocked' })
      await tx.put('operation', unknown.id, { ...unknown, status: 'cancel_pending', attempt: 1, executionStatus: 'unknown' })
    })
  } finally { await database.close() }
  const reopened = await fixture(test, f.path)
  await expect.poll(async () => (await reopened.service.operation(known.id))?.status).toBe('cancelled')
  expect((await reopened.service.operation(unknown.id))?.status).toBe('cancel_pending')
})

it('drains removed executors, ignores late observations and resumes the original reference after registration', async (test) => {
  const f = await fixture(test), entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  await f.save()
  const remove = f.attach({ observe: async () => { entered.resolve(undefined); await release.promise
    return { status: 'completed', output: {}, summary: 'Late result' } } })
  try {
    const operation = await f.start()
    await entered.promise
    const disposed = remove()
    release.resolve(undefined)
    await disposed
    expect((await f.service.operation(operation.id))?.status).not.toBe('completed')
    f.attach({ submit: async () => { throw new Error('Accepted work must not be submitted again') },
      observe: async () => ({ status: 'completed', output: {}, summary: 'Reconciled' }) })
    await expect.poll(async () => (await f.service.operation(operation.id))?.status).toBe('completed')
  } finally { release.resolve(undefined) }
})

it('preserves unfinished work and exact receipts across restart without requiring the original provider', async (test) => {
  const f = await fixture(test)
  const save = { requestId: requestId('save:stable'), rule: rule() }
  await f.service.saveRule(save)
  const start = { requestId: requestId('start:stable'), ruleId: ruleId('one'), payload: {}, matterKey: 'one' }
  const operation = await f.service.start(start)
  await f.ctx.fiber.dispose()
  const reopened = await fixture(test, f.path)
  expect(await reopened.service.start(start)).toEqual(operation)
  expect((await reopened.service.saveRule(save)).revision).toBe(1)
  expect((await reopened.service.snapshot()).operations).toHaveLength(1)
  const invalid = new AutomationError('AUTOMATION_INVALID_INPUT', 'Review the fields.')
  expect(remoteErrorOf(invalid)).toMatchObject({ code: 'AUTOMATION_INVALID_INPUT', details: {} })
})

it('keeps Webhook secrets out of connection records and rejects corrupt stored identities', async (test) => {
  const f = await fixture(test)
  const connection: T.AutomationConnection = { id: brandString<T.AutomationConnectionId>('slack'), kind: 'notification',
    name: 'Slack', enabled: true, provider: 'slack', endpoint: 'https://hooks.slack.com/services/secret',
    credentialRef: 'notification:slack', destination: '', status: 'unchecked', problem: null }
  expect(() => f.service.saveConnection({ requestId: requestId('connection:secret'), connection }))
    .toThrow(expect.objectContaining({ code: 'AUTOMATION_INVALID_INPUT' }))
  expect((await f.service.snapshot()).connections).toEqual([])
  await f.service.saveConnection({ requestId: requestId('connection:ref'), connection: { ...connection, endpoint: '' } })
  await f.save()
  await f.ctx.fiber.dispose()
  const db = new DatabaseSync(f.path)
  db.prepare("UPDATE automation_record SET id='wrong' WHERE kind='rule'").run()
  db.close()
  const broken = new AutomationDatabase(f.path)
  try { await expect(broken.open()).rejects.toMatchObject({ code: 'AUTOMATION_STORAGE' }) }
  finally { await broken.close() }
})

it('retains older unfinished operations and drains scoped reply-link generation before removal', async (test) => {
  const f = await fixture(test, undefined, 1)
  await f.save()
  await f.start('one', {}, 'older')
  await f.start('one', {}, 'middle')
  const latest = await f.start('one', {}, 'latest')
  expect((await f.service.snapshot()).operations).toHaveLength(3)
  f.attach()
  const operation = await f.running(latest)
  await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({
    questions: [{ key: 'review', prompt: 'Confirm?', choices: [] }],
  }))
  const question = (await f.service.questionsFor(operation.id))[0]!
  const entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const dispose = f.service.registerReplyLink(async () => {
    entered.resolve(undefined)
    await release.promise
    return 'https://example.test/answer'
  })
  try {
    const reading = f.service.replyLink(question)
    await entered.promise
    const stopped = dispose()
    expect(await f.service.replyLink(question)).toBeNull()
    release.resolve(undefined)
    expect(await reading).toBe('https://example.test/answer')
    await stopped
  } finally { release.resolve(undefined); await dispose() }
})

it('accepts intermediate questions before required final output and records rejected result events', async (test) => {
  const f = await fixture(test)
  await f.save(rule('one', { outputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] } }))
  f.attach()
  const operation = await f.running(await f.start())
  const waiting = await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({
    questions: [{ key: 'amount', prompt: 'Which amount?', choices: [] }],
  }))
  expect(waiting.status).toBe('waiting_answer')
  const question = (await f.service.questionsFor(operation.id))[0]!
  await f.service.answer({ requestId: requestId('amount:answer'), questionId: question.id, revision: question.revision, answer: '4' })
  await expect.poll(async () => (await f.service.operation(operation.id))?.attempt).toBe(2)
  const completed = await f.service.submitResult(operation.id, SessionId('internal'), 2, result({ output: { value: 4 },
    events: [{ id: 'forbidden', type: 'unauthorized.event', matterKey: 'one', payload: {} }],
  }))
  expect(completed.status).toBe('completed')
  expect(completed.problem).toContain('not_authorized')
  expect((await f.service.eventsFor(operation.id)).map(value => value.type)).toEqual(['manual.run'])
})

it('rejects failed-result business instructions atomically and never resubmits a known unknown reference', async (test) => {
  const f = await fixture(test)
  await f.save()
  let submits = 0
  let completed = false
  f.attach({ submit: async () => { submits++; return { kind: 'assistant', reference: 'session:internal', sessionId: SessionId('internal') } },
    observe: async () => completed ? { status: 'completed', output: {}, summary: 'Reconciled' }
      : { status: 'unknown', reason: 'Temporarily disconnected' },
  })
  const operation = await f.running(await f.start())
  await expect.poll(async () => (await f.service.operation(operation.id))?.status).toBe('result_unknown')
  await expect(f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({ outcome: 'failed',
    questions: [{ key: 'bad', prompt: 'Must not be committed', choices: [] }],
  }))).rejects.toMatchObject({ code: 'AUTOMATION_INVALID_INPUT' })
  expect(await f.service.questionsFor(operation.id)).toEqual([])
  completed = true
  await expect.poll(async () => (await f.service.operation(operation.id))?.status).toBe('completed')
  expect(submits).toBe(1)
})

it('denies undeclared child rules at direct and host-derived execution entrypoints', async (test) => {
  const f = await fixture(test)
  await f.ctx.plugin(AgentRegistry)
  await f.save(rule('child'))
  await f.save(rule('one', { childRuleIds: [] }))
  f.attach()
  const parent = await f.running(await f.start())
  const request = { requestId: requestId('child:denied'), ruleId: ruleId('child'), payload: {}, matterKey: 'child' }
  await expect(f.service.startFromOperation(request, parent.id)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  // Initiator attribution reads the Session identity; no Agent execution is needed for this service entrypoint.
  const agent = { session: { id: SessionId('internal') } } as Agent
  await expect(f.ctx.agents.withInitiator(agent, () => f.service.start(request)))
    .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  await f.service.submitResult(parent.id, SessionId('internal'), parent.attempt, result())
  await expect(f.ctx.agents.withInitiator(agent, () => f.service.start({ ...request, requestId: requestId('after:done') })))
    .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  expect((await f.service.notificationStates()).operations).toHaveLength(1)
})

it('inherits child request identity, root and depth and rejects target changes after parent admission', async (test) => {
  const f = await fixture(test)
  await f.save(rule('child'))
  await f.save(rule('one', { childRuleIds: [ruleId('child')] }))
  const parent = await f.start()
  const request = { requestId: requestId('child:allowed'), ruleId: ruleId('child'), payload: {}, matterKey: 'child' }
  const child = await f.service.startFromOperation(request, parent.id)
  expect([child.rootId, child.parentId, child.depth]).toEqual([parent.rootId, parent.id, parent.depth + 1])
  expect(await f.service.startFromOperation(request, parent.id)).toEqual(child)
  const otherParent = await f.start('one', {}, 'other')
  await expect(f.service.startFromOperation(request, otherParent.id)).rejects.toMatchObject({ code: 'AUTOMATION_REQUEST_CONFLICT' })
  await f.save(rule('child', { action: { kind: 'assistant', preset: 'broader', instructions: 'Changed target' } }))
  await expect(f.service.startFromOperation({ ...request, requestId: requestId('child:changed') }, parent.id))
    .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
})

it('checks the actual result initiator and admitted message before reading an existing result receipt', async (test) => {
  const f = await fixture(test)
  await f.ctx.plugin(SessionStore)
  await f.ctx.plugin(AgentRegistry)
  await f.save()
  f.attach()
  const operation = await f.running(await f.start()), completed = result()
  const foreign = { session: f.ctx.sessions.create(SessionId('foreign')) } as Agent
  const session = f.ctx.sessions.create(SessionId('internal')), actor = { session } as Agent
  let turn = 0
  const admit = (id = operation.id, attempt = operation.attempt) => {
    session.append('turn/start', { turn: ++turn })
    const message = createUserMessage({ content: [], source: { kind: 'automation', operationId: id,
      ruleId: operation.ruleId, attempt, form: 'notice', summary: 'Authorized automation input.' } })
    session.append('user/message', message, { surfaceOp: 'append' })
    return message.id
  }
  const submit = () => f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, completed)
  await expect(f.ctx.agents.withInitiator(foreign, submit)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  admit(brandString<T.AutomationOperationId>('another'))
  await expect(f.ctx.agents.withInitiator(actor, submit))
    .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  admit(operation.id, operation.attempt + 1)
  await expect(f.ctx.agents.withInitiator(actor, submit))
    .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  const messageId = admit()
  session.append('user/message', createUserMessage({ content: [], source: { kind: 'runtime-context' } }), { surfaceOp: 'append' })
  session.append('user/message', createUserMessage({ content: [], source: {
    kind: 'true-north-business', through: SessionSeq(0), form: 'notice', summary: 'Business command committed.',
  } }), { surfaceOp: 'append' })
  expect(f.service.inputAdmitted(session, messageId)).toBe(true)
  const checkpoint = f.ctx.sessionProjections.checkpoint(session)
  session.append('user/message', createUserMessage({ content: [], source: { kind: 'user' } }), { surfaceOp: 'append' })
  await expect(f.ctx.agents.withInitiator(actor, submit)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  expect(f.service.inputAdmitted(session, messageId)).toBe(true)
  const events = session.snapshotEvents(), cut = checkpoint.trueNorthAutomationInput!.seq + 1
  const restored = f.ctx.sessionProjections.restore(checkpoint, events.slice(cut),
    SessionLogOffset(cut), session.header, session.inheritedEventCount)
  const replayed = f.ctx.sessionProjections.restore({}, events, SessionLogOffset(0), session.header, session.inheritedEventCount)
  expect(restored.checkpoint.trueNorthAutomationInput).toEqual(replayed.checkpoint.trueNorthAutomationInput)
  const incompatible = f.ctx.sessionProjections.restore({ ...checkpoint, trueNorthAutomationInput: {
    ...checkpoint.trueNorthAutomationInput!, ver: 0,
  } }, events, SessionLogOffset(0), session.header, session.inheritedEventCount)
  expect(incompatible.checkpoint.trueNorthAutomationInput).toEqual(replayed.checkpoint.trueNorthAutomationInput)
  admit()
  session.append('user/message', createUserMessage({ content: [], source: { kind: 'schedule' } }), { surfaceOp: 'append' })
  await expect(f.ctx.agents.withInitiator(actor, submit)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  admit()
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
  await expect(f.ctx.agents.withInitiator(actor, submit)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  session.append('turn/start', { turn: ++turn })
  await expect(f.ctx.agents.withInitiator(actor, submit)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
  admit()
  session.append('user/message', createUserMessage({ content: [], source: { kind: 'runtime-context' } }), { surfaceOp: 'append' })
  const accepted = await f.ctx.agents.withInitiator(actor, submit)
  expect(accepted.status).toBe('completed')
  expect(await submit()).toEqual(accepted)
  await expect(f.ctx.agents.withInitiator(foreign, submit)).rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
})

it('does not reschedule cancelled, unknown, blocked or admitted work through manual review', async (test) => {
  const f = await fixture(test)
  await f.save()
  const states: T.AutomationStatus[] = ['cancel_pending', 'result_unknown', 'blocked', 'running', 'pending']
  const operations = await Promise.all(states.map(status => f.start('one', {}, status)))
  await f.ctx.fiber.dispose()
  const database = new AutomationDatabase(f.path)
  await database.open()
  try {
    await database.transaction(async (tx) => {
      for (const [index, operation] of operations.entries()) await tx.put('operation', operation.id, {
        ...operation, status: states[index]!, attempt: 1,
        problem: states[index] === 'blocked' ? 'derivation_limit' : null,
      })
    })
  } finally { await database.close() }
  const reopened = await fixture(test, f.path)
  for (const [index, operation] of operations.entries()) {
    await expect(reopened.service.recheck({ requestId: requestId(`forbidden-review:${index}`), operationId: operation.id,
      at: '2000-01-01T00:00:00.000Z', reason: 'Must not restart work' }))
      .rejects.toMatchObject({ code: 'AUTOMATION_PERMISSION_DENIED' })
    expect((await reopened.service.operation(operation.id))?.status).toBe(states[index])
  }
  expect((await reopened.service.snapshot()).rechecks).toEqual([])
})

for (const mode of ['pending', 'throw'] as const) it(`ignores a stale ${mode} observation after an answer schedules continuation`, async (test) => {
  const f = await fixture(test), entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  await f.save()
  let submissions = 0
  f.attach({ submit: async (operation) => {
    submissions++
    const execution: T.AutomationExecution = { kind: 'assistant', reference: 'session:internal', sessionId: SessionId('internal') }
    await f.service.reserveExecution(operation.id, execution)
    return execution
  }, observe: async (operation) => {
    if (operation.attempt === 1) {
      entered.resolve(undefined)
      await release.promise
      if (mode === 'throw') throw new Error('Old observation failed after the answer')
    }
    return { status: 'pending' }
  } })
  try {
    const operation = await f.running(await f.start())
    await entered.promise
    await f.service.submitResult(operation.id, SessionId('internal'), operation.attempt, result({
      questions: [{ key: 'continue', prompt: 'Continue?', choices: [] }],
    }))
    const question = (await f.service.questionsFor(operation.id))[0]!
    await f.service.answer({ requestId: requestId('continue:answer'), questionId: question.id,
      revision: question.revision, answer: 'Continue' })
    expect((await f.service.operation(operation.id))?.status).toBe('pending')
    release.resolve(undefined)
    await expect.poll(async () => (await f.service.operation(operation.id))?.attempt).toBe(2)
    expect(submissions).toBe(2)
    expect((await f.service.operation(operation.id))?.problem).toBeNull()
  } finally { release.resolve(undefined) }
})

it('settles cancel_pending to completed without spinning when execution finishes before cancellation confirms', async (test) => {
  const f = await fixture(test), entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  await f.save()
  let observations = 0
  f.attach({
    submit: async () => {
      entered.resolve(undefined)
      await release.promise
      return { kind: 'assistant', reference: 'session:late-done', sessionId: SessionId('late-done') }
    },
    cancel: async () => undefined,
    observe: async () => {
      observations++
      return { status: 'completed', output: { ok: true }, summary: 'Done before cancel' }
    },
  })
  try {
    const operation = await f.start()
    await entered.promise
    expect((await f.service.cancel({ requestId: requestId('cancel-late'), operationId: operation.id })).status).toBe('cancel_pending')
    release.resolve(undefined)
    await expect.poll(async () => (await f.service.operation(operation.id))?.status).toBe('completed')
    const settled = (await f.service.operation(operation.id))!
    expect(settled.waitingReason).toBe('Execution finished before cancellation was confirmed.')
    const countAfterSettle = observations
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(observations).toBe(countAfterSettle)
  } finally { release.resolve(undefined) }
})
