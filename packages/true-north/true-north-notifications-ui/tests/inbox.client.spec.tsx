// @vitest-environment jsdom
/** Native inbox controls preserve user intent, paging and view-only destination navigation. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type * as N from '@deepseek-ai/dsh-true-north-notifications/types'
import { InboxPage } from '../src/client/Inbox.tsx'
import { createInboxStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const row: N.NotificationRecord = {
  id: 'one' as N.NotificationId,
  source: 'expense',
  dedupeKey: 'month:2026-10',
  muteKey: 'month:2026-10',
  title: 'October statement',
  body: 'CNY · Income 0.00 · Expense 12.30',
  target: { kind: 'panel', panelId: 'true-north-expense' as N.NotificationPanelId },
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  readAt: null,
}
function unused(): never {
  throw new Error('The fixture does not read this framework seat.')
}
function fixture(
  state: N.InboxSnapshot = { items: [row], unreadCount: 3, offset: 0, pageSize: 1, total: 3, hasMore: true },
) {
  const store = createInboxStore().create(),
    send = vi.fn<Parameters<typeof InboxPage>[0]['send']>(),
    openTarget = vi.fn<Parameters<typeof InboxPage>[0]['openTarget']>().mockResolvedValue(true)
  const addresses: string[] = []
  function useResource<P extends keyof ResourceProtocolMap>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    addresses.push(address)
    const values: Partial<ResourceProtocolMap> = { 'true-north-notifications': state }
    return { status: 'live', value: values[new URL(address).hostname as P], failure: undefined }
  }
  send.mockImplementation(async (request) => {
    store.actions.begin(request)
    store.actions.uncertain()
  })
  const props: Parameters<typeof InboxPage>[0] = {
    t,
    send,
    openTarget,
    describe: value => ({ title: value.title, body: value.body, source: value.source }),
    useResource,
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    usePanelInfo: unused,
    useRemoteAccess: unused,
    useSessions: unused,
    useSessionStatus: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useSessionAccess: unused,
    useWorkspaceAccess: unused,
    useContextMenu: unused,
  }
  return { ...render(<InboxPage {...props} />), send, openTarget, store, addresses }
}

it('opens the destination without implicitly reading or muting the notification', async () => {
  const f = fixture()
  expect(screen.getByText(/Expenses ·/u)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.open }))
  await waitFor(() => {
    expect(f.openTarget).toHaveBeenCalledWith(row.target)
  })
  expect(f.send).not.toHaveBeenCalled()
})

it('marks all notifications read and retains the identical operation after an unknown response', async () => {
  const f = fixture()
  fireEvent.click(screen.getByRole('button', { name: en.markAllRead }))
  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toContain(en.saveFailed)
  })
  expect(f.send.mock.calls[0]?.[0].command).toEqual({ kind: 'markAllRead' })
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(f.send).toHaveBeenCalledTimes(2)
  })
  expect(f.send.mock.calls[1]?.[0]).toEqual(f.send.mock.calls[0]?.[0])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.next }).disabled).toBe(true)
})

it('requires explicit ignore confirmation and keeps navigation separate', async () => {
  const f = fixture()
  fireEvent.click(screen.getByRole('button', { name: en.ignore }))
  expect(f.send).not.toHaveBeenCalled()
  const modal = screen.getByRole('dialog', { name: en.ignoreTitle })
  fireEvent.click(within(modal).getByRole('button', { name: en.ignore }))
  await waitFor(() => {
    expect(f.send).toHaveBeenCalledOnce()
  })
  expect(f.send.mock.calls[0]?.[0].command).toEqual({ kind: 'ignore', id: row.id })
  expect(f.openTarget).not.toHaveBeenCalled()
})

it('requests bounded historical pages without copying notification data into the root store', async () => {
  const f = fixture()
  fireEvent.click(screen.getByRole('button', { name: en.next }))
  await waitFor(() => {
    expect(f.addresses.some(address => new URL(address).searchParams.get('offset') === '1')).toBe(true)
  })
  expect(Object.keys(f.store.getSnapshot())).toEqual(['offset', 'refresh', 'request', 'busy', 'failed'])
})
