/** The real Loader composition reopens inbox state in fresh isolated processes. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { resolveExampleMode, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it('retains source-scoped read and mute state through actual Loader process restarts', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'notifications-loader-')), configPath = join(root, 'cordis.yml'), mode = resolveExampleMode()
  test.onTestFinished(() => rm(root, { recursive: true, force: true }))
  await writeFile(configPath, JSON.stringify([{ id: 'inbox', name: new URL(`../${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url).href, config: { databasePath: join(root, 'inbox.sqlite'), maxInboxItems: 2 } }]))
  for (const stage of ['seed', 'reopen']) {
    const result = await runLoaderSmoke({ label: `notifications-${mode}-${stage}`, cwd: root, configPath,
      binScript: fileURLToPath(new URL('./fixtures/loader.ts', import.meta.url)), libBinScript: fileURLToPath(new URL('./fixtures/loader.ts', import.meta.url)), binArgs: [configPath, stage],
      tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)), sourceImport: 'tsx/esm', mode,
    })
    const line = result.stdout.split('\n').find(line => line.startsWith('NOTIFICATIONS:'))
    expect(line).toBeDefined()
    expect(JSON.parse(line!.slice('NOTIFICATIONS:'.length))).toEqual({ total: 2, unreadCount: 1, muted: 'muted', originalTitle: 'First source', read: true })
  }
})
