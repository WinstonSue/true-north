/** Real SQLite commands cover organization, versioned decisions, restart receipts and managed files. */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import Library, { type Config } from '../src/index.ts'
import type * as T from '../src/types.ts'

const key = () => brandString<T.LibraryCommandId>(randomUUID())
const capture: T.LibraryExtractedDocument = {
  schemaVersion: '1.0',
  url: 'https://daily.zhihu.com/story/1',
  ruleId: 'zhihu-daily',
  title: 'Captured document',
  author: 'Author',
  publishedTime: null,
  contentMarkdown: 'A complete captured paragraph.',
  images: [],
  status: 'ok',
  reasonCode: null,
}
async function fixture(test: TestContext, config?: Config) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'true-north-library-')))
  const ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const settings: Config = config ?? {
    databasePath: join(root, 'library.sqlite'),
    documentsPath: join(root, 'documents'),
    maxBatchItems: 100,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
    maxVideoBytes: 1024 * 1024,
  }
  const fiber = await ctx.plugin(Library, settings)
  return { root, ctx, fiber, config: settings, service: ctx.trueNorthLibrary }
}
function receipt(value: T.LibraryCommandResult): T.LibraryReceipt {
  if (value.status !== 'applied' && value.status !== 'noop')
    throw new Error(`Expected receipt: ${JSON.stringify(value)}`)
  return value
}
async function bookmark(service: Library, title = 'A bookmark', folderId?: T.LibraryFolderId) {
  const written = receipt(
    await service.execute(
      {
        kind: 'createBookmark',
        input: { title, url: `https://example.com/${randomUUID()}`, ...(folderId ? { folderId } : {}) },
      },
      key(),
    ),
  )
  return (await service.snapshot({})).items.find(value => value.id === written.output.id)!
}
async function folder(service: Library, name: string, parentId?: T.LibraryFolderId) {
  const written = receipt(
    await service.execute({ kind: 'createFolder', name, ...(parentId ? { parentId } : {}) }, key()),
  )
  return (await service.snapshot({})).folders.find(value => value.id === written.output.id)!
}

it('preserves explicit duplicate handling and URL-only saves never overwrite existing metadata', async (test) => {
  const { service } = await fixture(test)
  const create: T.LibraryCommand = {
    kind: 'createBookmark',
    input: { title: ' Original ', url: ' https://example.com/ ', excerpt: 'Keep this', tags: ['one', 'one'] },
  }
  const identity = key()
  const first = receipt(await service.execute(create, identity))
  expect(await service.execute(create, identity)).toEqual({ ...first, status: 'noop' })
  expect(await service.execute({ ...create, input: { ...create.input, title: 'Changed' } }, identity)).toEqual({
    status: 'rejected',
    code: 'idempotencyCollision',
  })
  expect(
    await service.execute({ kind: 'createBookmark', input: { title: 'Another', url: 'https://example.com/' } }, key()),
  ).toMatchObject({ status: 'rejected', code: 'duplicateUrl', existingId: first.output.id })
  expect(
    await service.execute({ kind: 'saveUrlBookmark', url: ' https://example.com/ ', title: 'Replacement' }, key()),
  ).toMatchObject({ status: 'noop', output: { id: first.output.id } })
  expect(await service.findByUrl('https://example.com/')).toMatchObject({
    title: 'Original',
    excerpt: 'Keep this',
    tags: ['one'],
    revision: 1,
  })
  expect(
    await service.execute(
      {
        kind: 'createBookmark',
        duplicate: 'saveAs',
        input: { title: 'Saved separately', url: 'https://example.com/' },
      },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
  expect((await service.snapshot({})).items).toHaveLength(2)
  expect(await service.pendingEvents(100)).toHaveLength(2)
})

it('serializes concurrent current-page saves into one record and retains independent exact retries', async (test) => {
  const { service } = await fixture(test)
  const first = key(),
    second = key(),
    command: T.LibraryCommand = { kind: 'saveUrlBookmark', url: 'https://example.com/concurrent' }
  expect(
    (await Promise.all([service.execute(command, first), service.execute(command, second)])).map(
      value => value.status,
    ),
  ).toEqual(['applied', 'noop'])
  expect((await service.snapshot({})).items).toHaveLength(1)
  expect(await service.execute(command, second)).toMatchObject({ status: 'noop' })
  expect(await service.pendingEvents(100)).toHaveLength(1)
})

it('rejects invalid URLs and title limits without consuming the reviewed command identity', async (test) => {
  const { service } = await fixture(test),
    identity = key()
  for (const input of [
    { title: '', url: 'https://example.com/' },
    { title: 'x'.repeat(256), url: 'https://example.com/' },
    { title: 'File', url: 'file:///tmp/not-a-bookmark' },
    { title: 'Script', url: 'javascript:alert(1)' },
  ])
    expect((await service.execute({ kind: 'createBookmark', input }, identity)).status).toBe('rejected')
  expect(await service.execute({ kind: 'saveUrlBookmark', url: 'https://example.com/valid' }, identity)).toMatchObject({
    status: 'applied',
  })
  expect((await service.snapshot({})).items[0]?.title).toBe('https://example.com/valid')
})

it('checks optimistic versions on edits and deletions while preserving soft-deleted metadata', async (test) => {
  const f = await fixture(test),
    item = await bookmark(f.service)
  expect(
    await f.service.execute(
      { kind: 'updateBookmark', id: item.id, expectedRevision: 1, input: { title: 'Reviewed change' } },
      key(),
    ),
  ).toMatchObject({ status: 'applied', resource: { revision: 2 } })
  expect(await f.service.execute({ kind: 'deleteItem', id: item.id, expectedRevision: 1 }, key())).toEqual({
    status: 'conflict',
    expectedRevision: 1,
    actualRevision: 2,
  })
  expect((await f.service.item(item.id))?.title).toBe('Reviewed change')
  await f.service.execute({ kind: 'deleteItem', id: item.id, expectedRevision: 2 }, key())
  expect(await f.service.item(item.id)).toBeNull()
  expect(await f.service.findByUrl(item.url!)).toBeNull()
  expect((await f.service.pendingEvents(100)).map(value => value.localId)).toEqual([
    'bookmarkCreated',
    'bookmarkUpdated',
    'bookmarkDeleted',
  ])
  const db = new DatabaseSync(f.config.databasePath, { readOnly: true })
  try {
    expect(db.prepare('SELECT deleted, revision FROM library_item WHERE id = ?').get(item.id)).toEqual({
      deleted: 1,
      revision: 3,
    })
  } finally {
    db.close()
  }
})

it('keeps nested folders acyclic and deleting a subtree returns its content to the root', async (test) => {
  const { service } = await fixture(test),
    parent = await folder(service, 'Parent'),
    child = await folder(service, 'Child', parent.id)
  const item = await bookmark(service, 'Nested content', child.id)
  expect(
    await service.execute(
      { kind: 'updateFolder', id: parent.id, expectedRevision: 1, name: 'Parent', parentId: child.id },
      key(),
    ),
  ).toEqual({ status: 'rejected', code: 'folderCycle' })
  expect((await service.snapshot({ folderId: parent.id })).items.map(value => value.id)).toEqual([item.id])
  expect((await service.snapshot({ folderId: null })).items).toEqual([])
  expect(await service.execute({ kind: 'deleteFolder', id: parent.id, expectedRevision: 1 }, key())).toMatchObject({
    status: 'applied',
    output: { affected: 2 },
  })
  const snapshot = await service.snapshot({ folderId: null })
  expect(snapshot.folders).toEqual([])
  expect(snapshot.items[0]).toMatchObject({ id: item.id, folderId: null, revision: 2 })
})

it('validates every selected item before an atomic mixed move or deletion', async (test) => {
  const { service } = await fixture(test),
    one = await bookmark(service, 'First'),
    two = await bookmark(service, 'Second'),
    target = await folder(service, 'Target')
  const selected = [one, two].map(value => ({ id: value.id, kind: value.kind, expectedRevision: value.revision }))
  await service.execute(
    { kind: 'updateBookmark', id: two.id, expectedRevision: 1, input: { title: 'Changed elsewhere' } },
    key(),
  )
  expect(await service.execute({ kind: 'batch', items: selected, action: 'move', folderId: target.id }, key())).toEqual(
    { status: 'conflict', expectedRevision: 1, actualRevision: 2 },
  )
  expect((await service.item(one.id))?.folderId).toBeNull()
  expect(
    await service.execute({ kind: 'batch', items: [selected[0]!, selected[0]!], action: 'delete' }, key()),
  ).toEqual({ status: 'rejected', code: 'invalidBatch' })
  const current = (await service.snapshot({})).items.map(value => ({
    id: value.id,
    kind: value.kind,
    expectedRevision: value.revision,
  }))
  expect(
    await service.execute({ kind: 'batch', items: current, action: 'move', folderId: target.id }, key()),
  ).toMatchObject({ status: 'applied', output: { affected: 2 } })
  expect((await service.snapshot({ folderId: target.id })).items).toHaveLength(2)
  const moved = (await service.snapshot({})).items.map(value => ({
    id: value.id,
    kind: value.kind,
    expectedRevision: value.revision,
  }))
  await service.execute({ kind: 'batch', items: moved, action: 'delete' }, key())
  expect((await service.snapshot({})).items).toEqual([])
})

it('saves reviewed captures as managed Markdown and reports missing artifacts without losing metadata', async (test) => {
  const f = await fixture(test),
    identity = key(),
    written = receipt(await f.service.execute({ kind: 'saveDocument', document: capture }, identity))
  const item = (await f.service.snapshot({})).items[0]!
  expect(item.markdownPath?.startsWith(f.config.documentsPath)).toBe(true)
  const content = await f.service.document(item.id)
  expect(content.status).toBe('ready')
  if (content.status !== 'ready') throw new Error('Expected a readable managed document')
  expect(content.markdown).toContain('A complete captured paragraph.')
  const before = await readFile(item.markdownPath!, 'utf8')
  await writeFile(item.markdownPath!, 'A locally edited document')
  expect(await f.service.execute({ kind: 'saveDocument', document: capture }, identity)).toEqual({
    ...written,
    status: 'noop',
  })
  expect(await readFile(item.markdownPath!, 'utf8')).toBe('A locally edited document')
  expect(before).toContain('# Captured document')
  await rm(item.markdownPath!)
  expect((await f.service.snapshot({})).items[0]).toMatchObject({ id: item.id, fileStatus: 'missing', revision: 1 })
  expect(await f.service.document(item.id)).toEqual({ status: 'unavailable', reason: 'missing' })
  expect(
    await f.service.execute(
      { kind: 'renameDocument', id: item.id, expectedRevision: 1, title: 'Renamed metadata' },
      key(),
    ),
  ).toMatchObject({ status: 'applied' })
})

it('refuses blocked, mismatched and oversized captures before publishing content metadata', async (test) => {
  const f = await fixture(test)
  for (const document of [
    { ...capture, status: 'blocked' as const },
    { ...capture, url: 'https://example.com/with-a-different-rule' },
    { ...capture, url: 'https://www.zhihu.com/signin', ruleId: 'zhihu-question' as const },
    { ...capture, url: 'https://user:password@example.com/article', ruleId: 'generic' as const },
    { ...capture, contentMarkdown: '你'.repeat(2000) },
  ])
    expect((await f.service.execute({ kind: 'saveDocument', document }, key())).status).toBe('rejected')
  expect((await f.service.snapshot({})).items).toEqual([])
  expect(await f.service.pendingEvents(100)).toEqual([])
})

it('restores exact receipts and pending facts across service restart without duplicating files or rows', async (test) => {
  const first = await fixture(test),
    identity = key(),
    command: T.LibraryCommand = {
      kind: 'createBookmark',
      input: { title: 'Durable', url: 'https://example.com/restart' },
    }
  const written = receipt(await first.service.execute(command, identity))
  const facts = await first.service.pendingEvents(100)
  expect(facts[0]?.commandId).toBe(identity)
  await first.fiber.dispose()
  const second = await fixture(test, first.config)
  expect(await second.service.execute(command, identity)).toEqual({ ...written, status: 'noop' })
  expect((await second.service.snapshot({})).items).toHaveLength(1)
  expect(await second.service.pendingEvents(100)).toEqual(facts)
  expect(await second.service.acknowledgeEvent(facts[0]!.id)).toBe(true)
  expect(await second.service.acknowledgeEvent(facts[0]!.id)).toBe(false)
  expect(await second.service.pendingEvents(100)).toEqual([])
  await second.fiber.dispose()
})

it('publishes committed changes to the native stream and refuses operations after disposal', async (test) => {
  const f = await fixture(test),
    lifetime = new AbortController(),
    watch = f.service.watch({}, lifetime.signal)[Symbol.asyncIterator]()
  const initial = await watch.next()
  if (initial.done) throw new Error('Expected a library baseline')
  expect(initial.value.items).toEqual([])
  const next = watch.next()
  await bookmark(f.service)
  const changed = await next
  if (changed.done) throw new Error('Expected a committed library update')
  expect(changed.value.items).toHaveLength(1)
  lifetime.abort()
  expect((await watch.next()).done).toBe(true)
  await f.fiber.dispose()
  await expect(f.service.snapshot({})).rejects.toMatchObject({ code: 'library/unavailable' })
})

it('recovers a prepared capture after a real SQLite rejection and indexes each path once', async (test) => {
  const f = await fixture(test),
    identity = key(),
    command: T.LibraryCommand = {
      kind: 'saveDocument',
      document: {
        ...capture,
        images: ['https://pic.zhimg.com/interrupted.png'],
        contentMarkdown: 'Saved body. ![Image](https://pic.zhimg.com/interrupted.png)',
      },
      assets: [
        {
          url: 'https://pic.zhimg.com/interrupted.png',
          mimeType: 'image/png',
          base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6pAAAAABJRU5ErkJggg==',
        },
      ],
    }
  const db = new DatabaseSync(f.config.databasePath)
  try {
    db.exec(
      "CREATE TRIGGER reject_capture BEFORE INSERT ON library_item WHEN NEW.kind = 'document' BEGIN SELECT RAISE(FAIL, 'storage injection'); END",
    )
    await expect(f.service.execute(command, identity)).rejects.toMatchObject({ code: 'library/storage' })
    expect((await f.service.snapshot({})).items).toEqual([])
    expect(await f.service.pendingEvents(100)).toEqual([])
    db.exec('DROP TRIGGER reject_capture')
  } finally {
    db.close()
  }
  expect(await f.service.syncDocuments()).toEqual({ available: true, imported: 1, missing: 0, skipped: 0 })
  const item = (await f.service.snapshot({})).items[0]!
  expect(await f.service.execute(command, identity)).toMatchObject({ status: 'noop', output: { id: item.id } })
  expect(await f.service.syncDocuments()).toEqual({ available: true, imported: 0, missing: 0, skipped: 0 })
  expect(await f.service.pendingEvents(100)).toHaveLength(1)
})

it('retains changed document metadata and tombstones while sync and restart leave its physical file in place', async (test) => {
  const first = await fixture(test)
  await first.service.execute({ kind: 'saveDocument', document: capture }, key())
  const original = (await first.service.snapshot({})).items[0]!,
    target = await folder(first.service, 'Documents')
  await first.service.execute(
    { kind: 'renameDocument', id: original.id, expectedRevision: 1, title: 'Human title' },
    key(),
  )
  await first.service.execute(
    {
      kind: 'batch',
      items: [{ id: original.id, kind: 'document', expectedRevision: 2 }],
      action: 'move',
      folderId: target.id,
    },
    key(),
  )
  await first.service.syncDocuments()
  expect((await first.service.snapshot({})).items[0]).toMatchObject({
    title: 'Human title',
    folderId: target.id,
    markdownPath: original.markdownPath,
    revision: 3,
  })
  await first.service.execute({ kind: 'deleteItem', id: original.id, expectedRevision: 3 }, key())
  await rm(join(original.articleDir!, 'capture.json'))
  expect(await readFile(original.markdownPath!, 'utf8')).toContain('A complete captured paragraph.')
  expect((await first.service.syncDocuments()).imported).toBe(0)
  await first.fiber.dispose()
  const second = await fixture(test, first.config)
  expect((await second.service.snapshot({})).items).toEqual([])
  expect((await second.service.syncDocuments()).imported).toBe(0)
  expect(await readFile(original.markdownPath!, 'utf8')).toContain('A complete captured paragraph.')
  await second.fiber.dispose()
})

it('isolates document-catalog failures from URL bookmarks and exposes explicit retry recovery', async (test) => {
  const first = await fixture(test)
  await first.service.execute({ kind: 'saveDocument', document: capture }, key())
  const captured = (await first.service.snapshot({})).items[0]!,
    metadataPath = join(captured.articleDir!, 'capture.json')
  const metadata = await readFile(metadataPath, 'utf8')
  await writeFile(metadataPath, '{incomplete metadata')
  await first.fiber.dispose()
  const second = await fixture(test, first.config)
  expect((await second.service.snapshot({})).documentSync).toBe('failed')
  expect(
    await second.service.execute({ kind: 'saveUrlBookmark', url: 'https://example.com/works-without-catalog' }, key()),
  ).toMatchObject({ status: 'applied' })
  expect(await second.service.syncDocuments()).toMatchObject({ imported: 0, skipped: 1 })
  await writeFile(metadataPath, metadata)
  expect(await second.service.syncDocuments()).toEqual({ available: true, imported: 0, missing: 0, skipped: 0 })
  expect((await second.service.snapshot({})).documentSync).toBe('ready')
  await second.fiber.dispose()
})

it('refuses a future SQLite generation without changing stored metadata', async (test) => {
  const first = await fixture(test)
  await bookmark(first.service, 'Preserved item')
  await first.fiber.dispose()
  const db = new DatabaseSync(first.config.databasePath)
  try {
    db.exec('PRAGMA user_version = 3')
  } finally {
    db.close()
  }
  await expect(fixture(test, first.config)).rejects.toMatchObject({ code: 'library/storage' })
  const preserved = new DatabaseSync(first.config.databasePath, { readOnly: true })
  try {
    expect(preserved.prepare('PRAGMA user_version').get()?.user_version).toBe(3)
    expect(preserved.prepare('SELECT count(*) AS count FROM library_item').get()?.count).toBe(1)
  } finally {
    preserved.close()
  }
})

it('upgrades V1 without rewriting records, receipts or tombstones', async (test) => {
  const first = await fixture(test)
  const bookmarkCommand = { kind: 'saveUrlBookmark', url: 'https://example.com/kept' } satisfies T.LibraryCommand
  const savedKey = key()
  const saved = receipt(await first.service.execute(bookmarkCommand, savedKey))
  const deleted = await bookmark(first.service, 'Deleted')
  await first.service.execute({ kind: 'deleteItem', id: deleted.id, expectedRevision: 1 }, key())
  await first.fiber.dispose()
  const db = new DatabaseSync(first.config.databasePath)
  const before = db.prepare('SELECT * FROM library_item ORDER BY id').all()
  db.exec('PRAGMA user_version = 1')
  db.close()

  const second = await fixture(test, first.config)
  expect(await second.service.execute(bookmarkCommand, savedKey)).toEqual({ ...saved, status: 'noop' })
  expect(await second.service.item(deleted.id)).toBeNull()
  const upgraded = new DatabaseSync(first.config.databasePath, { readOnly: true })
  try {
    expect(upgraded.prepare('PRAGMA user_version').get()?.user_version).toBe(2)
    expect(upgraded.prepare('SELECT * FROM library_item ORDER BY id').all()).toEqual(before)
  } finally { upgraded.close() }
})

it('publishes a verified video, replays an exact save, and recovers a finalized import once', async (test) => {
  const first = await fixture(test)
  const bytes = Buffer.from('private stage bytes already verified by the Desktop parser')
  const path = join(first.root, 'video.mp4')
  await writeFile(path, bytes)
  const commandId = key()
  const reviewed = { title: 'Reviewed video', folderId: null }
  const staged: T.LibraryStagedVideo = {
    path, sourceUrl: 'https://example.com/player', durationMs: 5432, byteLength: bytes.length,
    capturedAt: '2026-11-21T00:00:00.000Z', sha256: createHash('sha256').update(bytes).digest('hex'),
  }
  const saved = receipt(await first.service.saveCapturedVideo(staged, reviewed, commandId))
  const video = (await first.service.snapshot({ kind: 'video' })).items[0]!
  expect(saved.resource.uri).toBe(`tn://library/videos/${video.id}`)
  expect(video).toMatchObject({ title: reviewed.title, url: staged.sourceUrl, markdownPath: null,
    video: { byteLength: bytes.length, durationMs: 5432, sha256: staged.sha256 } })
  const managed = join(first.config.documentsPath, '.library-videos', video.id, 'video.mp4')
  expect(await readFile(managed)).toEqual(bytes)
  await rm(path)
  expect(await first.service.saveCapturedVideo(staged, reviewed, commandId)).toEqual({ ...saved, status: 'noop' })
  expect(await first.service.saveCapturedVideo(staged, { ...reviewed, title: 'Other title' }, commandId))
    .toEqual({ status: 'rejected', code: 'idempotencyCollision' })
  await first.fiber.dispose()

  const db = new DatabaseSync(first.config.databasePath)
  db.prepare('DELETE FROM library_item WHERE id = ?').run(video.id)
  db.prepare('DELETE FROM library_receipt WHERE command_id = ?').run(commandId)
  db.close()
  const restarted = await fixture(test, first.config)
  expect((await restarted.service.snapshot({ kind: 'video' })).items).toEqual([video])
  expect(await restarted.service.saveCapturedVideo(staged, reviewed, commandId)).toEqual({ ...saved, status: 'noop' })
  await restarted.service.execute({ kind: 'deleteItem', id: video.id, expectedRevision: 1 }, key())
  await restarted.fiber.dispose()
  expect((await (await fixture(test, first.config)).service.snapshot({ kind: 'video' })).items).toEqual([])
  expect(await readFile(managed)).toEqual(bytes)
})

it('discards an import whose staged bytes do not match the verified digest', async (test) => {
  const { root, config, service } = await fixture(test)
  const path = join(root, 'video.mp4')
  await writeFile(path, 'wrong')
  await expect(service.saveCapturedVideo({
    path, sourceUrl: 'https://example.com/player', durationMs: 5000, byteLength: 5,
    capturedAt: '2026-11-21T00:00:00.000Z', sha256: '0'.repeat(64),
  }, { title: 'Video', folderId: null }, key())).rejects.toMatchObject({ code: 'library/file' })
  expect((await service.snapshot({ kind: 'video' })).items).toEqual([])
  expect(await readdir(join(config.documentsPath, '.library-videos'))).toEqual([])
})

it('stores bounded authenticated images locally and exact retries preserve local image edits', async (test) => {
  const f = await fixture(test),
    url = 'https://pic.zhimg.com/capture.png',
    base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6pAAAAABJRU5ErkJggg=='
  const command: T.LibraryCommand = {
      kind: 'saveDocument',
      document: { ...capture, images: [url], contentMarkdown: `Readable body.\n\n![Image](${url})` },
      assets: [{ url, mimeType: 'image/png', base64 }],
    },
    id = key()
  const invalid: T.LibraryCommand = { ...command, assets: [{ url, mimeType: 'image/jpeg', base64 }] }
  expect(await f.service.execute(invalid, id)).toEqual({ status: 'rejected', code: 'invalidDocument' })
  expect((await f.service.snapshot({})).items).toEqual([])
  const saved = receipt(await f.service.execute(command, id)),
    item = (await f.service.snapshot({})).items.find(value => value.id === saved.output.id)
  if (!item?.articleDir || !item.markdownPath) throw new Error('Expected captured image directory')
  const files = await readdir(join(item.articleDir, 'images')),
    local = join(item.articleDir, 'images', files[0]!)
  expect(files).toHaveLength(1)
  expect(await readFile(local)).toEqual(Buffer.from(base64, 'base64'))
  expect(await readFile(item.markdownPath, 'utf8')).toContain(`./images/${files[0]}`)
  expect(await readFile(item.markdownPath, 'utf8')).not.toContain(url)
  await writeFile(local, 'User image edit')
  expect(await f.service.execute(command, id)).toMatchObject({ status: 'noop' })
  expect(await readFile(local, 'utf8')).toBe('User image edit')
  await f.fiber.dispose()
  const second = await fixture(test, f.config)
  expect(await second.service.item(item.id)).toMatchObject({ title: capture.title, fileStatus: 'ok' })
  expect((await second.service.syncDocuments()).imported).toBe(0)
  await second.fiber.dispose()
})

it('rejects unlisted, malformed or oversized images before writing capture files', async (test) => {
  const f = await fixture(test),
    url = 'https://pic.zhimg.com/image.png'
  for (const asset of [
    { url, mimeType: 'image/png', base64: 'invalid==' },
    { url, mimeType: 'image/svg+xml', base64: Buffer.from('<svg/>').toString('base64') },
    { url: 'file:///private/tmp/image.png', mimeType: 'image/png', base64: 'iVBORw0KGgo=' },
    { url: 'https://other.example/image.png', mimeType: 'image/png', base64: 'iVBORw0KGgo=' },
  ])
    expect(
      await f.service.execute({ kind: 'saveDocument', document: { ...capture, images: [url] }, assets: [asset] }, key()),
    ).toEqual({ status: 'rejected', code: 'invalidDocument' })
  expect(
    await f.service.execute(
      {
        kind: 'saveDocument',
        document: { ...capture, images: [url] },
        assets: [
          {
            url,
            mimeType: 'image/png',
            base64: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(17000)]).toString(
              'base64',
            ),
          },
        ],
      },
      key(),
    ),
  ).toEqual({ status: 'rejected', code: 'documentTooLarge' })
  expect(await readdir(f.config.documentsPath)).toEqual([])
})

it('discovers nested manually added Markdown once and retains reviewed metadata and tombstones across restart', async (test) => {
  const f = await fixture(test),
    directory = join(f.config.documentsPath, `library-item-${'c'.repeat(32)}`),
    path = join(directory, 'index.md')
  await mkdir(directory)
  await writeFile(path, '# Manual article\n\n链接：https://example.com/article\n\nA local document.')
  const outside = join(f.root, 'outside.md')
  await writeFile(outside, '# Outside private document')
  await symlink(outside, join(directory, 'outside.md'))
  expect(await f.service.syncDocuments()).toEqual({ available: true, imported: 1, missing: 0, skipped: 0 })
  const item = (await f.service.snapshot({})).items[0]!
  expect(item).toMatchObject({ title: 'Manual article', url: 'https://example.com/article', markdownPath: path })
  await f.service.execute({ kind: 'renameDocument', id: item.id, expectedRevision: 1, title: 'Reviewed title' }, key())
  await writeFile(path, '# Edited file title\n\nContent changed outside Library.')
  expect((await f.service.syncDocuments()).imported).toBe(0)
  expect(await f.service.item(item.id)).toMatchObject({ title: 'Reviewed title', revision: 2, markdownPath: path })
  expect(await f.service.document(item.id)).toMatchObject({
    status: 'ready',
    markdown: '# Edited file title\n\nContent changed outside Library.',
  })
  await rm(path)
  await symlink(outside, path)
  expect(await f.service.document(item.id)).toEqual({ status: 'unavailable', reason: 'unreadable' })
  expect(await f.service.item(item.id)).toMatchObject({ fileStatus: 'unreadable' })
  await rm(path)
  await writeFile(path, '# Restored local file')
  await f.service.execute({ kind: 'deleteItem', id: item.id, expectedRevision: 2 }, key())
  await f.fiber.dispose()
  const second = await fixture(test, f.config)
  expect((await second.service.snapshot({})).items).toEqual([])
  expect((await second.service.syncDocuments()).imported).toBe(0)
  expect(await readFile(path, 'utf8')).toBe('# Restored local file')
  await second.fiber.dispose()
})

it('links only reviewed registered documents to bookmarks and keeps URL-only metadata and file associations intact', async (test) => {
  const f = await fixture(test)
  await f.service.execute({ kind: 'saveDocument', document: capture }, key())
  const document = (await f.service.snapshot({})).items[0]!,
    saved = await bookmark(f.service, 'Bookmark with local article')
  await f.service.execute(
    { kind: 'renameDocument', id: document.id, expectedRevision: 1, title: 'Document changed' },
    key(),
  )
  expect(
    await f.service.execute(
      { kind: 'linkDocument', id: saved.id, expectedRevision: 1, document: { id: document.id, expectedRevision: 1 } },
      key(),
    ),
  ).toEqual({ status: 'conflict', expectedRevision: 1, actualRevision: 2 })
  const id = key(),
    command: T.LibraryCommand = {
      kind: 'linkDocument',
      id: saved.id,
      expectedRevision: 1,
      document: { id: document.id, expectedRevision: 2 },
    }
  expect(await f.service.execute(command, id)).toMatchObject({ status: 'applied', resource: { revision: 2 } })
  expect(await f.service.execute(command, id)).toMatchObject({ status: 'noop', resource: { revision: 2 } })
  const body = await f.service.document(saved.id)
  if (body.status !== 'ready') throw new Error('Expected the linked local document')
  expect(body.markdown).toContain('A complete captured paragraph.')
  expect(await f.service.item(saved.id)).toMatchObject({
    markdownPath: document.markdownPath,
    articleDir: document.articleDir,
  })
  await f.service.execute({ kind: 'saveUrlBookmark', url: saved.url!, title: 'Must not replace metadata' }, key())
  expect(await f.service.item(saved.id)).toMatchObject({
    title: saved.title,
    markdownPath: document.markdownPath,
    revision: 2,
  })
  expect(
    await f.service.execute(
      { kind: 'linkDocument', id: saved.id, expectedRevision: 2, document: { id: saved.id, expectedRevision: 1 } },
      key(),
    ),
  ).toMatchObject({ status: 'notFound' })
  expect(
    await f.service.execute({ kind: 'linkDocument', id: saved.id, expectedRevision: 1, document: null }, key()),
  ).toMatchObject({ status: 'conflict' })
  expect(
    await f.service.execute({ kind: 'linkDocument', id: saved.id, expectedRevision: 2, document: null }, key()),
  ).toMatchObject({ status: 'applied', resource: { revision: 3 } })
  expect(await f.service.item(saved.id)).toMatchObject({ markdownPath: null, articleDir: null, fileStatus: 'pending' })
  expect(await readFile(document.markdownPath!, 'utf8')).toContain('A complete captured paragraph.')
})
