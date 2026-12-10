/** Actual Loader processes recover prepared files and retain removed document identities. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'recovers a hard-exited Library capture through the %s Loader composition',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-library-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const config = join(root, 'cordis.yml')
    await writeFile(
      config,
      JSON.stringify([
        {
          id: 'library',
          name: new URL(`../${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url).href,
          config: {
            databasePath: join(root, 'library.sqlite'),
            documentsPath: join(root, 'documents'),
            maxBatchItems: 100,
            maxDocumentBytes: 4096,
            maxCaptureBytes: 16384,
            maxCaptureAssets: 10,
          },
        },
      ]),
    )
    for (const stage of ['seed', 'recover', 'deleted'] as const) {
      const output = await runLoaderSmoke({
        label: `library-${mode}-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        configPath: config,
        binArgs: [config, root, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
        expectedExitCode: stage === 'seed' ? 42 : 0,
      })
      const line = output.stdout.split('\n').find(value => value.startsWith('LIBRARY_CAPTURE:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('LIBRARY_CAPTURE:'.length))).toEqual({
        stage,
        prepared: true,
        rows: 0,
        ...(stage === 'recover' ? { replay: 'noop', facts: 1, fileRetained: true } : {}),
      })
    }
  },
)
