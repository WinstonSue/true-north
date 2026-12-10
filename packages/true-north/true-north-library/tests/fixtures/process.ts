/** Real Loader capture preparation, hard process loss and recovery across native SQLite owners. */
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '../../src/index.ts'
import type { LibraryCommand, LibraryCommandId } from '../../src/types.ts'

const [config, directory, stage] = process.argv.slice(2)
if (!config || !directory || !['seed', 'recover', 'deleted'].includes(stage ?? ''))
  throw new Error('Expected configuration, data root and capture stage')
const identity = brandString<LibraryCommandId>('captured-process-operation')
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6pAAAAABJRU5ErkJggg=='
const command: LibraryCommand = {
  kind: 'saveDocument',
  document: {
    schemaVersion: '1.0',
    url: 'https://example.org/article',
    ruleId: 'generic',
    title: 'Durable captured document',
    author: 'Article author',
    publishedTime: null,
    contentMarkdown: 'The complete article survives process interruption. ![Image](https://example.org/capture.png)',
    images: ['https://example.org/capture.png'],
    status: 'ok',
    reasonCode: null,
  },
}
command.assets = [{ url: 'https://example.org/capture.png', mimeType: 'image/png', base64: image }]
const ctx = await boot('true-north-library-capture-fixture', config)
try {
  if (stage === 'seed') {
    const db = new DatabaseSync(join(directory, 'library.sqlite'))
    try {
      db.exec(
        "CREATE TRIGGER reject_capture BEFORE INSERT ON library_item WHEN NEW.kind = 'document' BEGIN SELECT RAISE(FAIL, 'external SQLite refusal'); END",
      )
      let refused = false
      try {
        await ctx.trueNorthLibrary.execute(command, identity)
      } catch (error) {
        refused = typeof error === 'object' && error !== null && 'code' in error && error.code === 'library/storage'
      }
      if (!refused || (await ctx.trueNorthLibrary.snapshot({})).items.length !== 0)
        throw new Error('Expected a real SQLite refusal after file preparation')
      db.exec('DROP TRIGGER reject_capture')
    } finally {
      db.close()
    }
    console.log('LIBRARY_CAPTURE:' + JSON.stringify({ stage, prepared: true, rows: 0 }))
    process.exit(42)
  }
  const snapshot = await ctx.trueNorthLibrary.snapshot({})
  if (stage === 'recover') {
    if (snapshot.items.length !== 1) throw new Error('Expected exactly one recovered managed capture')
    const item = snapshot.items[0]!
    const replay = await ctx.trueNorthLibrary.execute(command, identity)
    const facts = await ctx.trueNorthLibrary.pendingEvents(100)
    if (replay.status !== 'noop' || facts.length !== 1 || facts[0]?.commandId !== identity)
      throw new Error('Recovery must retain one original receipt and fact')
    if (!item.markdownPath || !(await readFile(item.markdownPath, 'utf8')).includes('The complete article survives'))
      throw new Error('The prepared file must remain intact')
    if (!item.articleDir) throw new Error('Expected managed image directory')
    const images = await readdir(join(item.articleDir, 'images'))
    if (
      images.length !== 1 ||
      !(await readFile(join(item.articleDir, 'images', images[0]!))).equals(Buffer.from(image, 'base64'))
    )
      throw new Error('Offline images must survive the hard process exit')
    await ctx.trueNorthLibrary.execute(
      { kind: 'deleteItem', id: item.id, expectedRevision: item.revision },
      brandString<LibraryCommandId>('capture-user-remove'),
    )
    await ctx.trueNorthLibrary.syncDocuments()
    if ((await ctx.trueNorthLibrary.snapshot({})).items.length !== 0)
      throw new Error('Sync must retain the user removal')
    console.log(
      'LIBRARY_CAPTURE:' +
        JSON.stringify({
          stage,
          prepared: true,
          rows: 0,
          replay: replay.status,
          facts: facts.length,
          fileRetained: true,
        }),
    )
  } else {
    if (snapshot.items.length !== 0 || (await ctx.trueNorthLibrary.syncDocuments()).imported !== 0)
      throw new Error('Deleted captures must not return after restart')
    console.log('LIBRARY_CAPTURE:' + JSON.stringify({ stage, prepared: true, rows: 0 }))
  }
} finally {
  await ctx.fiber.dispose()
}
