// @vitest-environment jsdom
/** Native Library forms retain reviewed versions and uncertain commands across entry remounts. */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { LibraryItem, LibrarySnapshot } from '@deepseek-ai/dsh-true-north-library/types'
import { LibraryPage } from '../src/client/LibraryPage.tsx'
import { createLibraryStore } from '../src/client/store.ts'
import type { LibraryActions } from '../src/client/types.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const t = makeTranslate(en)
function item(id: string, title: string, revision = 1): LibraryItem {
  return {
    id: id as LibraryItem['id'],
    kind: 'bookmark',
    title,
    url: `https://example.com/${id}`,
    excerpt: '',
    tags: [],
    folderId: null,
    savedAt: '2026-11-13T00:00:00.000Z',
    markdownPath: null,
    articleDir: null,
    fileStatus: 'pending',
    author: null,
    publishedTime: null,
    revision,
    createdAt: '2026-11-13T00:00:00.000Z',
    updatedAt: '2026-11-13T00:00:00.000Z',
  }
}
function mount(
  execute: LibraryActions['execute'],
  initial: LibraryItem[] = [],
  overrides: Partial<LibraryActions> = {},
) {
  const store = createLibraryStore().create()
  type State = ReturnType<typeof store.getSnapshot>
  let data: LibrarySnapshot = {
    folders: [],
    items: initial,
    documentSync: 'ready',
    limits: {
      maxBatchItems: 100,
      maxDocumentBytes: 4096,
      maxCaptureBytes: 16384,
      maxCaptureAssets: 10,
      canOpenDocuments: false,
    },
  }
  function unused(): never {
    throw new Error('This Library page does not consume this standard framework seat')
  }
  function useResource<P extends keyof ResourceProtocolMap>(
    _address: string,
  ): ResourceSnapshot<ResourceProtocolMap[P]> {
    const values: Partial<ResourceProtocolMap> = { 'true-north-library': data }
    return { status: 'live', value: values['true-north-library' as P], failure: undefined }
  }
  function useStore<Selected>(selector: (state: State) => Selected): Selected {
    return selector(
      useSyncExternalStore(
        listener => store.subscribe(listener),
        () => store.getSnapshot(),
        () => store.getSnapshot(),
      ),
    )
  }
  const props: Parameters<typeof LibraryPage>[0] = {
    backToPlugins: () => {},
    openBrowser: vi.fn(() => true),
    renderFactorySlot: () => null,
    t,
    execute,
    useStore,
    actions: store.actions,
    useResource,
    sync: vi.fn(async () => ({
      ok: true as const,
      value: { available: true as const, imported: 0, missing: 0, skipped: 0 },
    })),
    current: vi.fn(async () => ({ ok: true as const, value: data })),
    document: vi.fn(),
    documentImages: vi.fn(),
    openDocument: vi.fn(),
    openVideo: vi.fn(),
    usePanelInfo: unused,
    useRemoteAccess: unused,
    useSessions: unused,
    useSessionStatus: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useSessionAccess: unused,
    useWorkspaceAccess: unused,
    useContextMenu: unused,
    ...overrides,
  }
  let rendered = render(<LibraryPage {...props} />)
  return {
    store,
    props,
    update(items: LibraryItem[]) {
      data = { ...data, items }
      rendered.rerender(<LibraryPage {...props} />)
    },
    remount() {
      rendered.unmount()
      rendered = render(<LibraryPage {...props} />)
    },
    unmount() {
      rendered.unmount()
    },
  }
}

it('opens the saved source through Browser and reports when the workbench is unavailable', () => {
  const saved = item('saved', 'Saved bookmark')
  const openBrowser = vi.fn(() => false)
  const execute = vi.fn<LibraryActions['execute']>()
  mount(execute, [saved], { openBrowser })
  fireEvent.click(screen.getByRole('button', { name: en.openUrl }))
  expect(openBrowser).toHaveBeenCalledExactlyOnceWith(saved.url)
  expect(screen.getByText(en.browserUnavailable)).toBeDefined()
  expect(execute).not.toHaveBeenCalled()
})

it('retains an unchanged URL save and command identity after a failed reply and entry remount', async () => {
  const execute = vi
    .fn<LibraryActions['execute']>()
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('library/storage', 'Uncertain response', {}) })
    .mockResolvedValueOnce({
      ok: true,
      value: { status: 'noop', resource: { uri: 'tn://library/bookmarks/one', revision: 1 }, output: {} },
    })
  const f = mount(execute)
  fireEvent.click(screen.getByRole('button', { name: en.add }))
  let dialog = screen.getByRole('dialog', { name: en.add })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.url }), {
    target: { value: 'https://example.com/new' },
  })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.titleOptional }), { target: { value: 'A title' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.unknown)
  })
  expect(within(dialog).getByRole('textbox', { name: en.url }).matches(':disabled')).toBe(true)
  expect(within(dialog).getByRole('button', { name: en.cancel }).hasAttribute('disabled')).toBe(true)
  f.remount()
  dialog = screen.getByRole('dialog', { name: en.add })
  fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  expect(execute.mock.calls).toHaveLength(2)
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
  expect(execute.mock.calls[0]?.[0]).toEqual({
    kind: 'saveUrlBookmark',
    title: 'A title',
    url: 'https://example.com/new',
    folderId: null,
  })
  expect(screen.getByRole('status').textContent).toBe(en.existing)
})

it('submits the originally reviewed record version and requires explicit reload after a conflict', async () => {
  const first = item('one', 'Original'),
    newer = item('one', 'Changed elsewhere', 2)
  const execute = vi
    .fn<LibraryActions['execute']>()
    .mockResolvedValueOnce({ ok: true, value: { status: 'conflict', expectedRevision: 1, actualRevision: 2 } })
    .mockResolvedValueOnce({
      ok: true,
      value: { status: 'applied', resource: { uri: 'tn://library/bookmarks/one', revision: 3 }, output: {} },
    })
  const f = mount(execute, [first])
  fireEvent.click(screen.getByRole('button', { name: en.edit }))
  const dialog = screen.getByRole('dialog', { name: en.edit })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.titleLabel }), { target: { value: 'My edit' } })
  f.update([newer])
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await screen.findByText(en.conflict)
  expect(execute.mock.calls[0]?.[0]).toMatchObject({
    kind: 'updateBookmark',
    expectedRevision: 1,
    input: { title: 'My edit' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: en.reload }))
  await waitFor(() => {
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.titleLabel }).value).toBe(
      'Changed elsewhere',
    )
  })
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  expect(execute.mock.calls[1]?.[0]).toMatchObject({
    kind: 'updateBookmark',
    expectedRevision: 2,
    input: { title: 'Changed elsewhere' },
  })
})

it('keeps selected batch versions when live metadata changes and shows the explicit removal review', async () => {
  const first = item('one', 'First'),
    second = item('two', 'Second')
  const execute = vi
    .fn<LibraryActions['execute']>()
    .mockResolvedValue({ ok: true, value: { status: 'conflict', expectedRevision: 1, actualRevision: 2 } })
  const f = mount(execute, [first, second])
  fireEvent.click(screen.getByRole('checkbox', { name: en.selectAll }))
  f.update([first, { ...second, revision: 2 }])
  fireEvent.click(screen.getByRole('button', { name: en.deleteSelected }))
  const dialog = screen.getByRole('dialog', { name: en.deleteTitle })
  expect(within(dialog).getByText(en.deleteHelp)).toBeTruthy()
  expect(execute).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.delete }))
  await screen.findByText(en.conflict)
  expect(execute.mock.calls[0]?.[0]).toMatchObject({
    kind: 'batch',
    action: 'delete',
    items: [
      { id: 'one', expectedRevision: 1 },
      { id: 'two', expectedRevision: 1 },
    ],
  })
})

it('renders a missing document without dropping its metadata or implying native opening is available', () => {
  const f = mount(vi.fn(), [
    {
      ...item('document', 'Saved article'),
      kind: 'document',
      fileStatus: 'missing',
      markdownPath: '/managed/index.md',
    },
  ])
  expect(screen.getByRole('heading', { name: 'Saved article' })).toBeTruthy()
  expect(screen.getByText(en.missing)).toBeTruthy()
  expect(screen.getByRole('button', { name: en.openDocument }).hasAttribute('disabled')).toBe(true)
  expect(f.props.openDocument).not.toHaveBeenCalled()
})

it('offers an explicit return to all items when the selected folder disappears', () => {
  const f = mount(vi.fn())
  f.store.actions.filter({ folder: brandString<LibraryFolderId>('removed-folder'), kind: 'all', keyword: '' })
  f.remount()
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain(en.folderMissing)
  fireEvent.click(within(notice).getByRole('button', { name: en.all }))
  expect(f.store.getSnapshot().folder).toBe('all')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('reviews the bookmark and document versions before linking their existing local artifact', async () => {
  const bookmark = item('bookmark', 'Bookmark'),
    document = {
      ...item('document', 'Local article', 2),
      kind: 'document' as const,
      markdownPath: '/managed/article.md',
      articleDir: '/managed',
      fileStatus: 'ok' as const,
    }
  const execute = vi.fn<LibraryActions['execute']>(async () => ({
    ok: true,
    value: { status: 'applied', resource: { uri: 'tn://library/bookmarks/bookmark', revision: 2 }, output: {} },
  }))
  mount(execute, [bookmark, document])
  fireEvent.click(screen.getByRole('button', { name: en.linkDocument }))
  const dialog = screen.getByRole('dialog', { name: en.linkDocument })
  await waitFor(() => {
    expect(within(dialog).getByRole('button', { name: en.save }).hasAttribute('disabled')).toBe(false)
  })
  fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: en.localDocument }))
  fireEvent.click(
    Array.from(globalThis.document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
      .filter(item => item.getAttribute('title') === 'Local article')
      .at(-1)!,
  )
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(execute).toHaveBeenCalledOnce()
  })
  expect(execute.mock.calls[0]?.[0]).toEqual({
    kind: 'linkDocument',
    id: 'bookmark',
    expectedRevision: 1,
    document: { id: 'document', expectedRevision: 2 },
  })
})

it('opens the native image reader with the exact content cut and cancels its read when the dialog closes', async () => {
  const record: LibraryItem = {
      ...item('document', 'Reader article'),
      kind: 'document',
      fileStatus: 'ok',
      markdownPath: '/managed/index.md',
      articleDir: '/managed',
    },
    f = mount(vi.fn(), [record])
  vi.mocked(f.props.document).mockResolvedValue({
    ok: true,
    value: { status: 'ready', item: record, markdown: '![Offline](images/one.png)', contentHash: 'b'.repeat(64) },
  })
  vi.mocked(f.props.documentImages).mockResolvedValue({
    ok: true,
    value: {
      status: 'ready',
      images: [{ status: 'unavailable', path: 'images/one.png', reason: 'missing' }],
      omitted: 0,
    },
  })
  fireEvent.click(screen.getByRole('button', { name: en.preview }))
  const dialog = await screen.findByRole('dialog', { name: 'Reader article' })
  await within(dialog).findByText(`${en.imagesFailed}: 1`)
  const call = vi.mocked(f.props.documentImages).mock.calls[0]!
  expect(call.slice(0, 3)).toEqual([record.id, record.revision, 'b'.repeat(64)])
  expect(call[3].aborted).toBe(false)
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  expect(call[3].aborted).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('discovers managed documents on entry and focus without replacing an unresolved user command', async () => {
  const sync = vi.fn<LibraryActions['sync']>(async () => ({
      ok: true,
      value: { available: true, imported: 1, missing: 0, skipped: 0 },
    })),
    f = mount(vi.fn(), [], { sync })
  await waitFor(() => {
    expect(f.store.getSnapshot().refresh).toBe(1)
  })
  const id = brandString<import('@deepseek-ai/dsh-true-north-library/types').LibraryCommandId>('pending-save'),
    command = { kind: 'saveUrlBookmark' as const, url: 'https://example.com/pending' }
  act(() => {
    f.store.actions.submit({ id, command })
    f.store.actions.failed(id, 'unknown', true)
  })
  fireEvent.focus(window)
  await waitFor(() => {
    expect(sync).toHaveBeenCalledTimes(2)
  })
  await waitFor(() => {
    expect(f.store.getSnapshot().refresh).toBe(2)
  })
  expect(f.store.getSnapshot()).toMatchObject({ pending: { id, command }, notice: 'unknown' })
})

it('coalesces focus events during discovery and does not report a late result after the page unmounts', async () => {
  let settle!: (value: Awaited<ReturnType<LibraryActions['sync']>>) => void
  const sync = vi.fn<LibraryActions['sync']>(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    ),
    f = mount(vi.fn(), [], { sync })
  expect(sync).toHaveBeenCalledOnce()
  fireEvent.focus(window)
  fireEvent.focus(window)
  expect(sync).toHaveBeenCalledOnce()
  const before = f.store.getSnapshot()
  f.unmount()
  await act(async () => {
    settle({ ok: true, value: { available: true, imported: 1, missing: 0, skipped: 0 } })
    await Promise.resolve()
  })
  expect(f.store.getSnapshot()).toEqual(before)
  fireEvent.focus(window)
  expect(sync).toHaveBeenCalledOnce()
})

it('shows indexing failure independently and retries discovery on the next focus', async () => {
  const sync = vi
    .fn<LibraryActions['sync']>()
    .mockRejectedValueOnce(new Error('Storage unavailable'))
    .mockResolvedValueOnce({ ok: true, value: { available: true, imported: 0, missing: 0, skipped: 0 } })
  mount(vi.fn(), [], { sync })
  await screen.findByText(en.loadFailed)
  fireEvent.focus(window)
  await waitFor(() => {
    expect(screen.queryByText(en.loadFailed)).toBeNull()
  })
  expect(sync).toHaveBeenCalledTimes(2)
})

it('runs one trailing discovery when focus returns during an active document scan', async () => {
  let settle!: (value: Awaited<ReturnType<LibraryActions['sync']>>) => void
  const ready = { ok: true as const, value: { available: true as const, imported: 0, missing: 0, skipped: 0 } }
  const sync = vi
    .fn<LibraryActions['sync']>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    )
    .mockResolvedValue(ready)
  const f = mount(vi.fn(), [], { sync })
  fireEvent.focus(window)
  fireEvent.focus(window)
  expect(sync).toHaveBeenCalledOnce()
  await act(async () => {
    settle(ready)
    await Promise.resolve()
  })
  await waitFor(() => {
    expect(f.store.getSnapshot().refresh).toBe(2)
  })
  expect(sync).toHaveBeenCalledTimes(2)
})
