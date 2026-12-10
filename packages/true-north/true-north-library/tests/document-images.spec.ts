/** Real SQLite and managed files constrain image bytes to the exact opened document. */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import Library, { type Config } from '../src/index.ts'
import { readLibraryFile } from '../src/document-images.ts'
import type * as T from '../src/types.ts'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6pAAAAABJRU5ErkJggg==',
  'base64',
)
const commandId = () => brandString<T.LibraryCommandId>(randomUUID())
async function fixture(test: TestContext, limits: Partial<Config> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'library-images-'))),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const config: Config = {
    databasePath: join(root, 'library.sqlite'),
    documentsPath: join(root, 'documents'),
    maxBatchItems: 100,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
    maxVideoBytes: 1024 * 1024,
    ...limits,
  }
  await ctx.plugin(Library, config)
  return { root, ctx, config, service: ctx.trueNorthLibrary }
}
async function ready(service: Library, id: T.LibraryItemId) {
  const value = await service.document(id)
  if (value.status !== 'ready') throw new Error(`Expected document, received ${JSON.stringify(value)}`)
  return value
}
async function manual(
  f: Awaited<ReturnType<typeof fixture>>,
  markdown: string,
  files: Record<string, Buffer | string> = {},
) {
  const directory = join(f.config.documentsPath, 'manual')
  await mkdir(join(directory, 'images'), { recursive: true })
  await writeFile(join(directory, 'article.md'), markdown)
  for (const [path, bytes] of Object.entries(files)) await writeFile(join(directory, path), bytes)
  await f.service.syncDocuments()
  const item = (await f.service.snapshot({})).items.find(
    value => value.markdownPath === join(directory, 'article.md'),
  )
  if (!item) throw new Error('Expected manually discovered document')
  return { directory, content: await ready(f.service, item.id) }
}
async function captured(f: Awaited<ReturnType<typeof fixture>>) {
  const url = 'https://pic.zhimg.com/reader.png'
  const result = await f.service.execute(
    {
      kind: 'saveDocument',
      document: {
        schemaVersion: '1.0',
        url: 'https://daily.zhihu.com/story/100',
        ruleId: 'zhihu-daily',
        title: 'Article',
        author: null,
        publishedTime: null,
        contentMarkdown: `Article body.\n\n![Offline](${url})`,
        images: [url],
        status: 'ok',
        reasonCode: null,
      },
      assets: [{ url, mimeType: 'image/png', base64: png.toString('base64') }],
    },
    commandId(),
  )
  if (result.status !== 'applied' || !result.output.id) throw new Error('Expected captured document')
  const item = (await f.service.snapshot({})).items.find(value => value.id === result.output.id)
  if (!item) throw new Error('Expected captured metadata')
  return ready(f.service, item.id)
}
function images(service: Library, content: Awaited<ReturnType<typeof ready>>, signal = new AbortController().signal) {
  return service.documentImages(content.item.id, content.item.revision, content.contentHash, signal)
}

it('returns captured raster bytes and accepts the current linked bookmark identity without writing receipts', async (test) => {
  const f = await fixture(test),
    content = await captured(f),
    before = await f.service.pendingEvents(100)
  expect(content.contentHash).toBe(
    createHash('sha256')
      .update(await readFile(content.item.markdownPath!))
      .digest('hex'),
  )
  const result = await images(f.service, content)
  expect(result).toMatchObject({
    status: 'ready',
    omitted: 0,
    images: [{ status: 'ready', mediaType: 'image/png', data: Uint8Array.from(png) }],
  })
  const bookmark = await f.service.execute(
    { kind: 'createBookmark', input: { title: 'Linked', url: 'https://example.com/linked' } },
    commandId(),
  )
  if (bookmark.status !== 'applied') throw new Error('Expected bookmark')
  const selected = (await f.service.snapshot({})).items.find(value => value.id === bookmark.output.id)!
  await f.service.execute(
    {
      kind: 'linkDocument',
      id: selected.id,
      expectedRevision: selected.revision,
      document: { id: content.item.id, expectedRevision: content.item.revision },
    },
    commandId(),
  )
  expect(await images(f.service, await ready(f.service, selected.id))).toEqual(result)
  expect(await f.service.pendingEvents(100)).toHaveLength(before.length + 2)
  await f.ctx.fiber.dispose()
  const restarted = new Context()
  test.onTestFinished(() => restarted.fiber.dispose())
  await restarted.plugin(Library, f.config)
  expect(await images(restarted.trueNorthLibrary, await ready(restarted.trueNorthLibrary, selected.id))).toEqual(result)
})

it('refuses stale metadata revisions and external Markdown changes even when the database revision is unchanged', async (test) => {
  const f = await fixture(test),
    content = await captured(f)
  await writeFile(content.item.markdownPath!, `${content.markdown}\nExternal edit`)
  expect(await images(f.service, content)).toEqual({ status: 'unavailable', reason: 'changed' })
  const current = await ready(f.service, content.item.id)
  expect(current.item.revision).toBe(content.item.revision)
  expect(current.contentHash).not.toBe(content.contentHash)
  await f.service.execute(
    { kind: 'renameDocument', id: content.item.id, expectedRevision: 1, title: 'Renamed' },
    commandId(),
  )
  expect(await images(f.service, current)).toEqual({ status: 'conflict', actualRevision: 2 })
})

it('reads manual relative and reference images with authored URL spelling and the first CommonMark definition', async (test) => {
  const f = await fixture(test),
    { content } = await manual(
      f,
      '# Manual\n\n![Space](./images/a%20b.png?size=1#view)\n![Ref][cover]\n\n[cover]: cover.png\n[cover]: ignored.png',
      { 'images/a b.png': png, 'cover.png': png },
    )
  expect(await images(f.service, content)).toEqual({
    status: 'ready',
    omitted: 0,
    images: [
      { status: 'ready', path: './images/a%20b.png?size=1#view', mediaType: 'image/png', data: Uint8Array.from(png) },
      { status: 'ready', path: 'cover.png', mediaType: 'image/png', data: Uint8Array.from(png) },
    ],
  })
})

it('reports traversal, encoded traversal, absolute paths and file URLs without exposing other article bytes', async (test) => {
  const f = await fixture(test),
    paths = [
      '../outside.png',
      '%2e%2e/outside.png',
      '/absolute.png',
      'file:///outside.png',
      'images%5Coutside.png',
      'C:/outside.png',
    ],
    { content } = await manual(f, paths.map(path => `![](${path})`).join('\n'))
  expect(await images(f.service, content)).toEqual({
    status: 'ready',
    omitted: 0,
    images: paths.map(path => ({ status: 'unavailable', path, reason: 'unsafePath' })),
  })
})

it.skipIf(process.platform === 'win32')(
  'refuses symbolic-link images, image parents and Markdown files',
  async (test) => {
    const f = await fixture(test),
      { directory, content } = await manual(f, '![](linked.png)\n![](alias/outside.png)')
    const outside = join(f.root, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'outside.png'), png)
    await symlink(join(outside, 'outside.png'), join(directory, 'linked.png'))
    await symlink(outside, join(directory, 'alias'))
    expect(await images(f.service, content)).toEqual({
      status: 'ready',
      omitted: 0,
      images: [
        { status: 'unavailable', path: 'linked.png', reason: 'unsafePath' },
        { status: 'unavailable', path: 'alias/outside.png', reason: 'unsafePath' },
      ],
    })
    await rm(content.item.markdownPath!)
    await writeFile(join(outside, 'outside.md'), content.markdown)
    await symlink(join(outside, 'outside.md'), content.item.markdownPath!)
    expect(await f.service.document(content.item.id)).toEqual({ status: 'unavailable', reason: 'unreadable' })
    expect(await images(f.service, content)).toEqual({ status: 'unavailable', reason: 'unsafePath' })
  },
)

it('keeps missing, unsupported and falsely named image failures visible while ignoring native remote images', async (test) => {
  const f = await fixture(test),
    { content } = await manual(
      f,
      '![](missing.png)\n![](fake.jpg)\n![](vector.svg)\n![](https://example.com/remote.png)',
      { 'fake.jpg': png, 'vector.svg': '<svg/>' },
    )
  expect(await images(f.service, content)).toEqual({
    status: 'ready',
    omitted: 0,
    images: [
      { status: 'unavailable', path: 'missing.png', reason: 'missing' },
      { status: 'unavailable', path: 'fake.jpg', reason: 'unsupported' },
      { status: 'unavailable', path: 'vector.svg', reason: 'unsupported' },
    ],
  })
})

it('bounds image count and total bytes with complete omission and failure results', async (test) => {
  const f = await fixture(test, { maxCaptureAssets: 2, maxCaptureBytes: 80 }),
    { content } = await manual(f, '![](one.png)\n![](two.png)\n![](three.png)', {
      'one.png': png,
      'two.png': png,
      'three.png': png,
    })
  expect(await images(f.service, content)).toEqual({
    status: 'ready',
    omitted: 1,
    images: [
      { status: 'unavailable', path: 'one.png', reason: 'tooLarge' },
      { status: 'unavailable', path: 'two.png', reason: 'tooLarge' },
    ],
  })
})

it('does not authorize undeclared capture files or edited bytes under the original SHA filename', async (test) => {
  const f = await fixture(test),
    content = await captured(f)
  const directory = content.item.articleDir!,
    asset = /\.\/images\/([a-f0-9]+\.png)/u.exec(content.markdown)?.[1]
  if (!asset) throw new Error('Expected capture image filename')
  await writeFile(join(directory, 'images', asset), Buffer.concat([png, Buffer.from('edit')]))
  expect(await images(f.service, content)).toMatchObject({
    status: 'ready',
    images: [{ status: 'unavailable', reason: 'unsupported' }],
  })
  await writeFile(join(directory, 'extra.png'), png)
  await writeFile(content.item.markdownPath!, '![](extra.png)')
  expect(await images(f.service, await ready(f.service, content.item.id))).toEqual({
    status: 'ready',
    omitted: 0,
    images: [{ status: 'unavailable', path: 'extra.png', reason: 'notDeclared' }],
  })
  await writeFile(join(directory, 'capture.json'), '{broken')
  expect(await images(f.service, await ready(f.service, content.item.id))).toEqual({
    status: 'unavailable',
    reason: 'unreadable',
  })
})

it('does not read deleted or unrelated identities and rejects already cancelled reads without changing metadata', async (test) => {
  const f = await fixture(test),
    content = await captured(f),
    controller = new AbortController(),
    before = await f.service.pendingEvents(100)
  controller.abort()
  await expect(images(f.service, content, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(await f.service.pendingEvents(100)).toEqual(before)
  expect(
    await f.service.documentImages(
      brandString<T.LibraryItemId>('unregistered'),
      1,
      content.contentHash,
      new AbortController().signal,
    ),
  ).toEqual({ status: 'notFound' })
  await f.service.execute({ kind: 'deleteItem', id: content.item.id, expectedRevision: 1 }, commandId())
  expect(await images(f.service, content)).toEqual({ status: 'notFound' })
})

it.skipIf(process.platform === 'win32')(
  'accepts a configured root alias but refuses paths outside the configured root',
  async (test) => {
    const f = await fixture(test),
      alias = join(f.root, 'root-alias')
    await manual(f, 'Manual')
    await symlink(f.config.documentsPath, alias)
    const signal = new AbortController().signal
    expect(await readLibraryFile(alias, join(alias, 'manual/article.md'), 4096, signal)).toMatchObject({
      status: 'ready',
    })
    expect(await readLibraryFile(alias, join(f.root, 'library.sqlite'), 4096, signal)).toEqual({
      status: 'unavailable',
      reason: 'unsafePath',
    })
  },
)

it('requires the durable intent for capture images but permits a separate manual document in that directory', async (test) => {
  const f = await fixture(test), capturedContent = await captured(f), directory = capturedContent.item.articleDir!
  await writeFile(join(directory, 'notes.md'), '![](cover.png)')
  await writeFile(join(directory, 'cover.png'), png)
  await f.service.syncDocuments()
  const notes = (await f.service.snapshot({})).items.find(item => item.markdownPath === join(directory, 'notes.md'))!
  expect(await images(f.service, await ready(f.service, notes.id))).toMatchObject({ status: 'ready', images: [{ status: 'ready', path: 'cover.png' }] })
  await rm(join(directory, 'capture.json'))
  expect(await images(f.service, capturedContent)).toEqual({ status: 'unavailable', reason: 'missing' })
})
