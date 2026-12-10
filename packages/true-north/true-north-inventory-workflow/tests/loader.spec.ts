/** Actual configured Host processes retain native plan ownership through restart and rollback. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'retains receipt-owned stock rollback through the %s Loader composition',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-inventory-workflow-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const face = mode === 'src' ? 'src/index.ts' : 'lib/index.js',
      config = join(root, 'cordis.yml')
    await writeFile(
      config,
      JSON.stringify(
        ['inventory', 'workflow', 'inventory-workflow'].map(name => ({
          id: name,
          name: new URL(`../../../true-north/true-north-${name}/${face}`, import.meta.url).href,
          config:
            name === 'inventory'
              ? { databasePath: join(root, 'inventory.sqlite') }
              : name === 'workflow'
                ? { databasePath: join(root, 'workflow.sqlite') }
                : {},
        })),
      ),
    )
    for (const stage of ['seed', 'rollback', 'replay'] as const) {
      const result = await runLoaderSmoke({
        label: `inventory-workflow-${mode}-${stage}`,
        cwd: root,
        configPath: config,
        binScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        binArgs: [config, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('INVENTORY_WORKFLOW:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('INVENTORY_WORKFLOW:'.length))).toEqual({
        stage,
        status: stage === 'seed' ? 'completed' : 'rolled_back',
        quantity: stage === 'seed' ? 4 : 0,
        archived: stage !== 'seed',
        movements: stage === 'seed' ? 4 : 8,
        inverse: stage === 'seed' ? null : stage === 'rollback' ? 'applied' : 'noop',
      })
    }
  },
)
