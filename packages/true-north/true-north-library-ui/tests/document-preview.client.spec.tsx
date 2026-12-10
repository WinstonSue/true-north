// @vitest-environment jsdom
/** Native Markdown image wiring and view-owned Blob lifetimes; image decoding is verified in Desktop. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  LibraryDocumentContent,
  LibraryDocumentImagesResult,
  LibraryItemId,
} from '@deepseek-ai/dsh-true-north-library/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { DocumentPreview } from '../src/client/DocumentPreview.tsx'
import type { LibraryActions } from '../src/client/types.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

const t = makeTranslate(en),
  labels = { code: { copyLabel: en.copy, copiedLabel: en.copied }, footnotes: en.footnotes }
const create = vi.fn<(value: Blob) => string>(),
  revoke = vi.fn<(value: string) => void>()
beforeEach(() => {
  const OriginalURL = URL
  let sequence = 0
  create.mockImplementation(() => `blob:https://library.test/${++sequence}`)
  vi.stubGlobal(
    'URL',
    class extends OriginalURL {
      static override createObjectURL = create
      static override revokeObjectURL = revoke
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
function document(id = 'document'): Extract<LibraryDocumentContent, { status: 'ready' }> {
  return {
    status: 'ready',
    contentHash: 'a'.repeat(64),
    markdown: '![Offline](images/one.png)\n![Missing](images/two.png)',
    item: {
      id: brandString<LibraryItemId>(id),
      kind: 'document',
      title: 'Article',
      url: null,
      excerpt: '',
      tags: [],
      folderId: null,
      savedAt: '2026-11-13T00:00:00Z',
      markdownPath: '/managed/article.md',
      articleDir: '/managed',
      fileStatus: 'ok',
      author: null,
      publishedTime: null,
      revision: 3,
      createdAt: '2026-11-13T00:00:00Z',
      updatedAt: '2026-11-13T00:00:00Z',
    },
  }
}
const success = (): RemoteResult<LibraryDocumentImagesResult> => ({
  ok: true,
  value: {
    status: 'ready',
    omitted: 0,
    images: [{ status: 'ready', path: 'images/one.png', mediaType: 'image/png', data: new Uint8Array([137, 80]) }],
  },
})
function mount(read: LibraryActions['documentImages'], content = document(), reload = vi.fn()) {
  return render(
    <DocumentPreview
      key={content.item.id}
      content={content}
      documentImages={read}
      labels={labels}
      t={t}
      onReload={reload}
    />,
  )
}

it('passes exact document identity and puts Host-vouched Blob URLs into the real Markdown img element', async () => {
  const read = vi.fn<LibraryActions['documentImages']>(async () => success()),
    content = document(),
    rendered = mount(read, content)
  const image = await screen.findByRole('img', { name: 'Offline' })
  expect(image.getAttribute('src')).toBe('blob:https://library.test/1')
  expect(create.mock.calls[0]?.[0].type).toBe('image/png')
  expect(read.mock.calls[0]?.slice(0, 3)).toEqual([content.item.id, content.item.revision, content.contentHash])
  const signal = read.mock.calls[0]?.[3]
  expect(signal?.aborted).toBe(false)
  expect(screen.queryByRole('img', { name: 'Missing' })).toBeNull()
  rendered.unmount()
  expect(signal?.aborted).toBe(true)
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:https://library.test/1')
})

it('shows separate server failure, omission and native image decoding failure counts', async () => {
  const read = vi.fn<LibraryActions['documentImages']>(async () => ({
    ok: true,
    value: {
      status: 'ready',
      omitted: 2,
      images: [
        { status: 'ready', path: 'images/one.png', mediaType: 'image/png', data: new Uint8Array([137, 80]) },
        { status: 'unavailable', path: 'images/two.png', reason: 'missing' },
      ],
    },
  }))
  mount(read)
  const image = await screen.findByRole('img', { name: 'Offline' })
  expect(screen.getByText(`${en.imagesFailed}: 1`)).toBeTruthy()
  expect(screen.getByText(`${en.imagesOmitted}: 2`)).toBeTruthy()
  fireEvent.error(image)
  expect(screen.getByText(`${en.imagesFailed}: 2`)).toBeTruthy()
  expect(screen.queryByRole('img', { name: 'Offline' })).toBeNull()
  read.mockResolvedValueOnce(success())
  fireEvent.click(screen.getByRole('button', { name: en.retryImages }))
  await waitFor(() => { expect(screen.getByRole('img', { name: 'Offline' }).getAttribute('src')).toBe('blob:https://library.test/2') })
  expect(revoke).toHaveBeenCalledWith('blob:https://library.test/1')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('aborts a closed preview and ignores late bytes before allocating any Blob URL', async () => {
  let settle!: (value: RemoteResult<LibraryDocumentImagesResult>) => void
  const read = vi.fn<LibraryActions['documentImages']>(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    ),
    rendered = mount(read)
  expect(screen.getByRole('status').textContent).toBe(en.imagesLoading)
  rendered.unmount()
  expect(read.mock.calls[0]?.[3].aborted).toBe(true)
  settle(success())
  await Promise.resolve()
  expect(create).not.toHaveBeenCalled()
  expect(revoke).not.toHaveBeenCalled()
})

it('releases the previous document URLs when the selected document changes', async () => {
  const read = vi.fn<LibraryActions['documentImages']>(async () => success()),
    rendered = mount(read)
  await screen.findByRole('img', { name: 'Offline' })
  const next = document('second')
  rendered.rerender(
    <DocumentPreview key={next.item.id} content={next} documentImages={read} labels={labels} t={t} onReload={vi.fn()} />,
  )
  await waitFor(() => {
    expect(screen.getByRole('img', { name: 'Offline' }).getAttribute('src')).toBe('blob:https://library.test/2')
  })
  expect(revoke).toHaveBeenCalledWith('blob:https://library.test/1')
  expect(read.mock.calls[0]?.[3].aborted).toBe(true)
})

it('reloads the whole document after a changed-content response and retries failed image reads explicitly', async () => {
  const reload = vi.fn(),
    read = vi.fn<LibraryActions['documentImages']>(async () => ({
      ok: true,
      value: { status: 'unavailable', reason: 'changed' },
    })),
    rendered = mount(read, document(), reload)
  await screen.findByText(en.documentChanged)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(reload).toHaveBeenCalledOnce()
  rendered.unmount()
  read
    .mockResolvedValueOnce({ ok: true, value: { status: 'unavailable', reason: 'unreadable' } })
    .mockResolvedValueOnce(success())
  mount(read)
  await screen.findByText(en.imagesFailed)
  fireEvent.click(screen.getByRole('button', { name: en.retryImages }))
  await screen.findByRole('img', { name: 'Offline' })
  expect(read).toHaveBeenCalledTimes(3)
})
