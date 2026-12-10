/** Native-controller delegation coalesces exact opens without retaining another Agent owner. */
import { expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkflowTicketId } from '@deepseek-ai/dsh-true-north-workflow/types'
import { ConflictConversations } from '../src/conversations.ts'
import type { WorkflowConflictBeginResult } from '../src/types.ts'

const binding = { ticketId: brandString<WorkflowTicketId>('ticket'), revision: 4 }
const sessionId = SessionId('workflow-conflict-ticket-v4')
// The controller retains the actual Agent; this delegate only forwards its opaque identity.
const agent = {} as Agent
type Controller = ConstructorParameters<typeof ConflictConversations>[0]['controller']
function fixture() {
  const resolveAgent = vi.fn<Controller['resolveAgent']>(async () => ({ agent }))
  const create = vi.fn(async () => ({ sessionId }))
  const check = vi.fn(async (): Promise<{ status: 'conflict'; actualRevision: number } | null> => null)
  const begin = vi.fn(async (): Promise<WorkflowConflictBeginResult> => ({ status: 'existing' }))
  const owner = new ConflictConversations({ controller: { resolveAgent, create }, presetId: 'conflict', check })
  const conversations = {
    open: (selected: typeof binding) => owner.open(selected, begin),
    dispose: () => owner.dispose(),
  }
  return { resolveAgent, create, check, begin, conversations }
}

it('reopens an existing conversation through native restoration without creating another Session', async () => {
  const f = fixture()
  expect(await f.conversations.open(binding)).toEqual({ status: 'existing', sessionId })
  expect(f.resolveAgent).toHaveBeenCalledExactlyOnceWith(sessionId)
  expect(f.begin).toHaveBeenCalledExactlyOnceWith(agent, binding)
  expect(f.create).not.toHaveBeenCalled()
  expect(f.check).not.toHaveBeenCalled()
})

it('creates the reviewed identity with its dedicated preset only after a native not-found result', async () => {
  const f = fixture()
  f.resolveAgent.mockResolvedValueOnce({ error: new RemoteError('session/not-found', 'Not found', { sessionId }) })
  f.begin.mockResolvedValueOnce({ status: 'started' })
  expect(await f.conversations.open(binding)).toEqual({ status: 'started', sessionId })
  expect(f.check).toHaveBeenCalledExactlyOnceWith(binding)
  expect(f.create).toHaveBeenCalledExactlyOnceWith({ sessionId, agentPreset: 'conflict' })
  expect(f.resolveAgent).toHaveBeenCalledTimes(2)
})

it('coalesces concurrent exact opens and snapshots the selected ticket before asynchronous work', async () => {
  const f = fixture(),
    pending = Promise.withResolvers<{ agent: Agent }>()
  f.resolveAgent.mockReturnValueOnce(pending.promise)
  const selected = { ...binding }
  const first = f.conversations.open(selected)
  expect(f.conversations.open(binding)).toBe(first)
  selected.revision = 9
  pending.resolve({ agent })
  expect(await first).toEqual({ status: 'existing', sessionId })
  expect(f.begin).toHaveBeenCalledExactlyOnceWith(agent, binding)
})

it('refuses stale new investigations without creating a Session or starting the Agent', async () => {
  const f = fixture()
  f.resolveAgent.mockResolvedValueOnce({ error: new RemoteError('session/not-found', 'Not found', { sessionId }) })
  f.check.mockResolvedValueOnce({ status: 'conflict', actualRevision: 5 })
  expect(await f.conversations.open(binding)).toEqual({ status: 'conflict', actualRevision: 5 })
  expect(f.create).not.toHaveBeenCalled()
  expect(f.begin).not.toHaveBeenCalled()
})

it('preserves a writer-held failure instead of creating a replacement conversation', async () => {
  const f = fixture()
  const error = new RemoteError('session/writer-held', 'Writer held', { sessionId })
  f.resolveAgent.mockResolvedValueOnce({ error })
  await expect(f.conversations.open(binding)).rejects.toBe(error)
  expect(f.create).not.toHaveBeenCalled()
  expect(f.begin).not.toHaveBeenCalled()
})

it('drains restoration and refuses new work when the controller contribution is removed', async () => {
  const f = fixture(),
    pending = Promise.withResolvers<{ agent: Agent }>()
  f.resolveAgent.mockReturnValueOnce(pending.promise)
  const opened = f.conversations.open(binding)
  let drained = false
  const disposed = f.conversations.dispose().then(() => {
    drained = true
  })
  await Promise.resolve()
  expect(drained).toBe(false)
  expect(await f.conversations.open(binding)).toEqual({ status: 'unavailable' })
  pending.resolve({ agent })
  expect(await opened).toEqual({ status: 'unavailable' })
  await disposed
  expect(f.begin).not.toHaveBeenCalled()
  expect(f.create).not.toHaveBeenCalled()
})
