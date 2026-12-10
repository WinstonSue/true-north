/** Real provider registration exposes current metadata and removes every capability on unload. */
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import Library from '@deepseek-ai/dsh-true-north-library'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import * as LibraryWorkflow from '../src/index.ts'

it('publishes the paired create/inverse/read capabilities and removes them before releasing domain storage', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-library-provider-')),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Library, {
    databasePath: join(root, 'library.sqlite'),
    documentsPath: join(root, 'documents'),
    maxBatchItems: 10,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
  })
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 100,
    maxEventAttempts: 8,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 50, notificationRetryDelayMs: 1000,
  })
  const provider = await ctx.plugin(LibraryWorkflow, { eventBatchSize: 10, retryDelayMs: 100 })
  const before = ctx.trueNorthWorkflow.catalog()
  expect(before.commands['library.createBookmark']?.compensate).toBe('library.deleteBookmark')
  expect(before.commands['library.readBookmark']?.readOnly).toBe(true)
  expect(Object.keys(before.resources)).toEqual(['library.library', 'library.bookmark', 'library.document'])
  await provider.dispose()
  expect(ctx.trueNorthWorkflow.catalog().commands).toEqual({})
  expect(ctx.trueNorthWorkflow.catalog().resources).toEqual({})
  expect((await ctx.trueNorthLibrary.snapshot({})).items).toEqual([])
})
