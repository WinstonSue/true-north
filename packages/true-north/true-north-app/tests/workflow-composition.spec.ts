/** Real Loader processes reconcile an uncertain workflow against the native ledger receipt. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'reconciles reviewed expense and compensation through Loader across %s process restarts',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-workflow-composition-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const configPath = join(root, 'cordis.yml')
    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'workflow',
          name: new URL(
            `../../true-north-workflow/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`,
            import.meta.url,
          ).href,
          config: { databasePath: join(root, 'workflow.sqlite') },
        },
        {
          id: 'expense',
          name: new URL(`../../true-north-expense/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url)
            .href,
          config: { databasePath: join(root, 'expense.sqlite') },
        },
      ]),
    )
    for (const stage of ['seed', 'read'] as const) {
      const result = await runLoaderSmoke({
        label: `true-north-workflow-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/workflow.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/workflow.ts', import.meta.url)),
        configPath,
        binArgs: [configPath, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(line => line.startsWith('TRUE_NORTH_WORKFLOW:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('TRUE_NORTH_WORKFLOW:'.length))).toEqual(
        stage === 'seed'
          ? { stage, before: 'result_unknown', transactions: 1, plans: 1, workspace: 'confirming', total: 12.3 }
          : {
            stage,
            before: 'completed',
            transactions: 1,
            plans: 1,
            workspace: 'adopted',
            total: 12.3,
            rollback: 'applied',
            after: 'rolled_back',
            remaining: 0,
          },
      )
    }
  },
)
