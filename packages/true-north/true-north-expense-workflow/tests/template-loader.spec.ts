/** Published template metadata and the exact user confirmation survive native Host process restarts. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'restores the real todo-to-expense confirmation through the %s Loader composition',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-expense-template-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const face = mode === 'src' ? 'src/index.ts' : 'lib/index.js',
      config = join(root, 'cordis.yml')
    await writeFile(
      config,
      JSON.stringify(
        ['growth', 'expense', 'workflow', 'growth-workflow', 'expense-workflow'].map(name => ({
          id: name,
          name: new URL(`../../../true-north/true-north-${name}/${face}`, import.meta.url).href,
          config:
            name === 'growth'
              ? { databasePath: join(root, 'growth.sqlite'), maintenanceIntervalMs: 0 }
              : name === 'expense'
                ? { databasePath: join(root, 'expense.sqlite') }
                : name === 'workflow'
                  ? { databasePath: join(root, 'workflow.sqlite') }
                  : {},
        })),
      ),
    )
    for (const stage of ['seed', 'confirm', 'replay'] as const) {
      const result = await runLoaderSmoke({
        label: `expense-template-${mode}-${stage}`,
        cwd: root,
        configPath: config,
        binScript: fileURLToPath(new URL('./fixtures/template-process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/template-process.ts', import.meta.url)),
        binArgs: [config, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('EXPENSE_TEMPLATE:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('EXPENSE_TEMPLATE:'.length))).toEqual({
        stage,
        status: stage === 'seed' ? 'awaiting_interaction' : stage === 'confirm' ? 'completed' : 'rolled_back',
        transactions: stage === 'confirm' ? 1 : 0,
        sourceEvents: 1,
        plans: 1,
        titleBound: true,
        dateBound: true,
        sourceDone: true,
        inverse: stage === 'replay' ? 'applied' : null,
      })
    }
  },
)
