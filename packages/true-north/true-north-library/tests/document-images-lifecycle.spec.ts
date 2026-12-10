/** A held native file descriptor makes cancellation and service drain observable. */
import type { FileHandle } from 'node:fs/promises'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi, type TestContext } from 'vitest'
import Library from '../src/index.ts'

const control = vi.hoisted(() => ({
  path: '',
  opened: undefined as (() => void) | undefined,
  release: undefined as Promise<void> | undefined,
  handle: undefined as FileHandle | undefined,
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const handle = await fs.open(...args)
      if (String(args[0]) === control.path) {
        control.handle = handle
        control.opened?.()
        await control.release
      }
      return handle
    },
  }
})
afterEach(() => {
  control.path = ''
  control.opened = undefined
  control.release = undefined
  control.handle = undefined
})
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
async function fixture(test: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'library-image-drain-'))),
    ctx = new Context()
  const release = deferred(),
    entered = deferred()
  test.onTestFinished(async () => {
    release.resolve()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const documentsPath = join(root, 'documents'),
    path = join(documentsPath, 'image.png')
  await mkdir(documentsPath)
  await writeFile(join(documentsPath, 'article.md'), '![](image.png)')
  await writeFile(path, Buffer.from('iVBORw0KGgo=', 'base64'))
  await ctx.plugin(Library, {
    databasePath: join(root, 'library.sqlite'),
    documentsPath,
    maxBatchItems: 10,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 8192,
    maxCaptureAssets: 10,
  })
  const item = (await ctx.trueNorthLibrary.snapshot({})).items[0]!
  const content = await ctx.trueNorthLibrary.document(item.id)
  if (content.status !== 'ready') throw new Error('Expected document')
  control.path = path
  control.opened = entered.resolve
  control.release = release.promise
  return { ctx, content, release, entered }
}

it('keeps disposal pending until an admitted image descriptor closes and rejects new reads', async (test) => {
  const f = await fixture(test),
    { item, contentHash } = f.content,
    service = f.ctx.trueNorthLibrary
  const read = service.documentImages(item.id, item.revision, contentHash, new AbortController().signal)
  const rejected = expect(read).rejects.toMatchObject({ name: 'AbortError' })
  await f.entered.promise
  let stopped = false
  const dispose = f.ctx.fiber.dispose().then(() => {
    stopped = true
  })
  await Promise.resolve()
  expect(stopped).toBe(false)
  expect(await control.handle?.stat()).toBeDefined()
  f.release.resolve()
  await rejected
  await dispose
  expect(stopped).toBe(true)
  await expect(service.item(item.id)).rejects.toMatchObject({ code: 'library/unavailable' })
  await expect(control.handle?.stat()).rejects.toMatchObject({ code: 'EBADF' })
})

it('closes the descriptor before caller cancellation settles and the next admitted operation runs', async (test) => {
  const f = await fixture(test),
    { item, contentHash } = f.content,
    caller = new AbortController()
  const read = f.ctx.trueNorthLibrary.documentImages(item.id, item.revision, contentHash, caller.signal)
  const rejected = expect(read).rejects.toMatchObject({ name: 'AbortError' })
  await f.entered.promise
  let nextRead = false
  const queued = f.ctx.trueNorthLibrary.item(item.id).then((value) => {
    nextRead = true
    return value
  })
  caller.abort()
  await Promise.resolve()
  expect(nextRead).toBe(false)
  expect(await control.handle?.stat()).toBeDefined()
  f.release.resolve()
  await rejected
  expect(await queued).toMatchObject({ id: item.id })
  await expect(control.handle?.stat()).rejects.toMatchObject({ code: 'EBADF' })
})

it('rejects a content edit placed after the Markdown check but before image bytes return', async (test) => {
  const f = await fixture(test),
    { item, contentHash } = f.content
  const read = f.ctx.trueNorthLibrary.documentImages(item.id, item.revision, contentHash, new AbortController().signal)
  await f.entered.promise
  await writeFile(item.markdownPath!, 'Changed document')
  f.release.resolve()
  expect(await read).toEqual({ status: 'unavailable', reason: 'changed' })
})
