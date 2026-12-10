/** Fresh configured Hosts retain current domain resources beside immutable older conflict evidence. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { expect, it, onTestFinished } from 'vitest'

it.each(['src', 'lib'] as const)(
  'reads live resources and old conflict evidence through the %s Loader after restart',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-resources-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const face = mode === 'src' ? 'src/index.ts' : 'lib/index.js',
      config = join(root, 'cordis.yml')
    const entry = (path: string, settings = {}) => ({
      name: new URL(`../../../../${path}/${face}`, import.meta.url).href,
      config: settings,
    })
    await writeFile(
      config,
      JSON.stringify([
        entry('packages/core/system-prompt'),
        entry('packages/core/tools'),
        entry('packages/mcp/mcp-resources'),
        entry('packages/true-north/true-north-library', {
          databasePath: join(root, 'library.sqlite'),
          documentsPath: join(root, 'documents'),
        }),
        entry('packages/true-north/true-north-workflow', { databasePath: join(root, 'workflow.sqlite') }),
        entry('packages/true-north/true-north-resources', { pageSize: 1, maxOutputBytes: 4096 }),
      ]),
    )
    for (const stage of ['seed', 'change', 'replay'] as const) {
      const result = await runLoaderSmoke({
        label: `true-north-resources-${mode}-${stage}`,
        cwd: root,
        configPath: config,
        binScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        binArgs: [config, stage, join(root, 'library.sqlite')],
        mode,
        sourceImport: 'tsx/esm',
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('TRUE_NORTH_RESOURCES:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('TRUE_NORTH_RESOURCES:'.length))).toEqual({
        stage,
        version: stage === 'seed' ? 1 : 2,
        title: stage === 'seed' ? 'At conflict' : 'Current after restart',
        evidenceVersion: '1',
        evidenceTitle: 'At conflict',
        receipts: stage === 'seed' ? 1 : 2,
        templates: 1,
        records: 1,
      })
    }
  },
)
